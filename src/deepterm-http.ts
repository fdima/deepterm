import { DeepTermError } from './types.js';
import { log } from './deepterm-log.js';
import type { Metrics } from './deepterm-log.js';

function metadata(url: string, init: RequestInit): Metrics {
    const path = new URL(url).pathname;
    const endpoint = path.endsWith('/users/current') ? 'profile' : path.includes('/chat_session/') ? 'sessions' :
        path.endsWith('/history_messages') ? 'history' : path.endsWith('/create_pow_challenge') ? 'pow' :
        path.endsWith('/completion') ? 'completion' : path.endsWith('/upload_file') ? 'upload' : 'files';
    return { endpoint, method: init.method === 'POST' ? 'POST' : 'GET' };
}

export const REQUEST_TIMEOUT = 30_000;
export const UPLOAD_TIMEOUT = 120_000;
export const STREAM_TIMEOUT = 120_000;

export function safeError(error: unknown): DeepTermError {
    return error instanceof DeepTermError ? error : new DeepTermError('unexpected');
}

export function reportError(error: unknown): void {
    const safe = safeError(error);
    log('error', { status: safe.status });
    process.stderr.write(`${safe.message}\n`);
}

export function checkStatus(status: number): void {
    if (status >= 200 && status < 300) return;
    const kind = status === 401 ? 'auth' : status === 403 ? 'blocked' :
        status === 429 ? 'rate-limit' : status >= 500 ? 'server' : 'unexpected';
    throw new DeepTermError(kind, status);
}

export function checkEnvelope(value: unknown): asserts value is Record<string, any> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DeepTermError('unexpected');
    const obj = value as Record<string, any>;
    // Подтверждено users/current с неверным токеном: HTTP 200, code 40003.
    if (obj.code === 40003) { log('error', { code: 40003 }); throw new DeepTermError('auth'); }
    // Неизвестные прикладные коды не объявляем ошибкой авторизации.
    if ((obj.code !== undefined && obj.code !== 0) ||
        (obj.data?.biz_code !== undefined && obj.data.biz_code !== 0)) throw new DeepTermError('unexpected');
}

// Таймер отменяет также чтение тела. Поток создаёт новый предел на каждый фрагмент.
export async function within<T>(operation: () => Promise<T>, controller: AbortController, ms: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([operation(), new Promise<never>((_, reject) => {
            timer = setTimeout(() => { controller.abort(); reject(new DeepTermError('timeout')); }, ms);
        })]);
    } catch (error) {
        if (controller.signal.aborted) throw new DeepTermError('timeout');
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

async function connect(url: string, init: RequestInit, controller: AbortController): Promise<Response> {
    try { return await fetch(url, { ...init, signal: controller.signal }); }
    catch { throw new DeepTermError(controller.signal.aborted ? 'timeout' : 'network'); }
}

export async function requestJson<T>(url: string, init: RequestInit, ms = REQUEST_TIMEOUT): Promise<T> {
    const controller = new AbortController();
    const start = Date.now();
    log('request', metadata(url, init));
    try {
        return await within(async () => {
            const response = await connect(url, init, controller);
            log('response', { ...metadata(url, init), status: response.status, ms: Date.now() - start });
            checkStatus(response.status);
            let json: unknown;
            try { json = await response.json(); } catch { throw new DeepTermError('unexpected'); }
            checkEnvelope(json);
            return json as T;
        }, controller, ms);
    } finally { controller.abort(); }
}

export async function* responseChunks(url: string, init: RequestInit, ms = STREAM_TIMEOUT): AsyncGenerator<string> {
    const controller = new AbortController();
    const start = Date.now();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let chunks = 0;
    log('request', metadata(url, init));
    try {
        // Заголовки и первый фрагмент делят один предел ожидания.
        const response = await within(() => connect(url, init, controller), controller, ms);
        checkStatus(response.status);
        log('response', { ...metadata(url, init), status: response.status, ms: Date.now() - start });
        if (!response.body) throw new DeepTermError('unexpected');
        reader = response.body.getReader();
        const decoder = new TextDecoder();
        let first = true;
        while (true) {
            const remaining = first ? Math.max(1, ms - (Date.now() - start)) : ms;
            const result = await within(() => reader!.read(), controller, remaining);
            first = false;
            if (result.done) break;
            chunks++;
            log('debug', { chunks, bytes: result.value.byteLength, ms: Date.now() - start });
            yield decoder.decode(result.value, { stream: true });
        }
        const tail = decoder.decode();
        if (tail) yield tail;
    } catch (error) {
        if (error instanceof DeepTermError) throw error;
        throw new DeepTermError('network');
    } finally {
        controller.abort();
        if (reader) { await reader.cancel().catch(() => {}); reader.releaseLock(); }
        log('stream', { chunks, ms: Date.now() - start });
    }
}
