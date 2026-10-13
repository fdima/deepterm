import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { StringDecoder } from 'node:string_decoder';
import type { Socket } from 'node:net';
import { parseToken, saveToken, validateToken, type AuthContext } from './deepterm-auth.js';
import { DeepTermError } from './types.js';
import { reportError } from './deepterm-http.js';

export async function ask(text: string): Promise<string> {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    const abort = new AbortController();
    rl.once('SIGINT', () => abort.abort());
    try { return await rl.question(text, { signal: abort.signal }); }
    catch { throw new DeepTermError('cancelled'); }
    finally { rl.close(); }
}

export function hiddenInput(): Promise<string> {
    if (!process.stdin.isTTY) return Promise.reject(new DeepTermError('input'));
    const oldRaw = process.stdin.isRaw;
    process.stdin.setRawMode(true);
    process.stdin.resume();
    return new Promise((resolve, reject) => {
        let value = '';
        const decoder = new StringDecoder('utf8');
        const finish = (error?: DeepTermError) => {
            process.stdin.off('data', receive);
            process.stdin.setRawMode(oldRaw);
            process.stdin.pause();
            process.stderr.write('\n');
            error ? reject(error) : resolve(value);
        };
        const receive = (data: Buffer | string) => {
            const text = typeof data === 'string' ? data : decoder.write(data);
            for (const char of text.replace(/\x1b\[20[01]~/g, '')) {
                if (char === '\x03' || char === '\x04') return finish(new DeepTermError('cancelled'));
                if (char === '\r' || char === '\n') return finish();
                if (char === '\x7f' || char === '\b') value = value.slice(0, -1);
                else value += char;
                if (value.length > 8192) return finish(new DeepTermError('input'));
            }
        };
        process.stdin.on('data', receive);
        process.stderr.write('Вставьте токен или JSON (ввод скрыт), затем Enter: ');
    });
}

export async function startReceiver(validate = validateToken, timeoutMs = 180_000) {
    const nonce = randomBytes(24).toString('hex');
    const origin = 'https://chat.deepseek.com';
    let busy = false;
    let settled = false;
    let resolveResult!: (token: string | null) => void;
    const result = new Promise<string | null>(resolve => { resolveResult = resolve; });
    let timer: ReturnType<typeof setTimeout>;
    const sockets = new Set<Socket>();
    const closeConnections = () => {
        server.closeAllConnections();
        for (const socket of sockets) socket.destroy();
    };
    const server = createServer(async (req, res) => {
        if (req.headers.origin !== origin || req.url !== `/${nonce}`) { res.writeHead(403).end(); return; }
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Cache-Control', 'no-store');
        if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Methods', 'POST');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
            res.setHeader('Access-Control-Allow-Private-Network', 'true');
            res.writeHead(204).end(); return;
        }
        if (req.method !== 'POST') { res.writeHead(405).end(); return; }
        if (busy || settled) { res.writeHead(409).end(); return; }
        if (Number(req.headers['content-length'] || 0) > 16384) { res.writeHead(413).end(); return; }
        busy = true;
        try {
            let body = '';
            let bytes = 0;
            for await (const part of req) {
                bytes += Buffer.byteLength(part);
                if (bytes > 16384) { res.writeHead(413).end(); return; }
                body += part.toString();
            }
            if (settled) { res.writeHead(410).end(); return; }
            const token = parseToken(body);
            clearTimeout(timer);
            await validate(token);
            if (settled) { res.writeHead(410).end(); return; }
            res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Токен проверен. Вернитесь в терминал.');
            finish(token);
        } catch (error) {
            if (!settled) reportError(error);
            if (!res.headersSent) res.writeHead(400).end('Токен не принят. Проверьте терминал.');
            if (!settled) {
                clearTimeout(timer);
                timer = setTimeout(() => finish(null), Math.max(1, deadline - Date.now()));
            }
        } finally { busy = false; }
    });
    server.requestTimeout = 30_000;
    server.on('connection', socket => {
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
    });
    server.headersTimeout = 10_000;
    const finish = (token: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        server.close();
        server.closeIdleConnections();
        if (token === null) closeConnections();
        resolveResult(token);
    };
    await new Promise<void>((resolve, reject) => {
        server.once('error', () => reject(new DeepTermError('network')));
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new DeepTermError('unexpected');
    const deadline = Date.now() + timeoutMs;
    timer = setTimeout(() => finish(null), timeoutMs);
    const url = `http://127.0.0.1:${address.port}/${nonce}`;
    const snippet = `void (async()=>{try{const raw=localStorage.getItem('userToken');if(!raw)throw 0;const {value}=JSON.parse(raw);if(typeof value!=='string'||!value)throw 0;const r=await fetch(${JSON.stringify(url)},{method:'POST',headers:{'Content-Type':'text/plain'},body:value});console.info(r.ok?'Токен передан, вернитесь в терминал.':'Токен не принят, проверьте терминал.');}catch{console.info('Передача не удалась. Выберите ручную вставку в терминале.');}})();`;
    return { result, snippet, close: () => { finish(null); closeConnections(); } };
}

async function browserToken(): Promise<string | null> {
    const receiver = await startReceiver();
    process.stderr.write('Откройте https://chat.deepseek.com/ на этой машине и войдите. Вставьте в консоль DevTools:\n');
    process.stderr.write(`${receiver.snippet}\nОжидание 3 минуты. Нажмите M для ручного ввода или Ctrl+C для отмены.\n`);
    const oldRaw = process.stdin.isRaw;
    process.stdin.setRawMode(true);
    process.stdin.resume();
    let cancel!: (reason: DeepTermError) => void;
    let manual!: (value: null) => void;
    const input = new Promise<null>((resolve, reject) => { manual = resolve; cancel = reject; });
    const onData = (data: Buffer | string) => {
        const text = data.toString();
        if (text.includes('\x03')) cancel(new DeepTermError('cancelled'));
        else if (/m|м/i.test(text)) manual(null);
    };
    process.stdin.on('data', onData);
    try { return await Promise.race([receiver.result, input]); }
    finally {
        receiver.close();
        process.stdin.off('data', onData);
        process.stdin.setRawMode(oldRaw);
        process.stdin.pause();
    }
}

export async function authWizard(context: AuthContext): Promise<void> {
    if (!process.stdin.isTTY) throw new DeepTermError('missing-token');
    let token = '';
    while (!token) {
        const mode = (await ask('Получение токена: [1] браузер на этой машине, [2] ручная вставка (в том числе SSH), [0] отмена: ')).trim();
        if (mode === '0') throw new DeepTermError('cancelled');
        try {
            if (mode === '1') {
                token = await browserToken() || '';
                if (!token) { process.stderr.write('Приёмник закрыт. Можно повторить или выбрать ручную вставку.\n'); continue; }
            } else if (mode === '2') {
                process.stderr.write('На сайте DeepSeek: DevTools → Application/Storage → localStorage → userToken. Скопируйте JSON или поле value.\n');
                token = parseToken(await hiddenInput());
                await validateToken(token);
            } else continue;
        } catch (error) {
            token = '';
            if (error instanceof DeepTermError && error.kind === 'cancelled') throw error;
            reportError(error);
        }
    }
    try {
        saveToken(context.path, token);
        process.stderr.write(`Настройки сохранены: ${context.path}\n`);
    } catch (error) {
        reportError(error);
        if (!/^(y|д)$/i.test((await ask('Использовать проверенный токен только сейчас? [y/N]: ')).trim())) throw error;
    }
    if (context.source === 'environment' || context.source === 'automatic') {
        process.stderr.write('Если DEEPSEEK_TOKEN экспортирован в оболочке, обновите или удалите его: он перекрывает .env при следующем запуске.\n');
    }
    context.token = token;
    context.source = 'wizard';
}
