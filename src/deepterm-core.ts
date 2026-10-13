import { headers } from './deepterm-headers.js';
import { solve } from './wasm-solver.js';
import { requestJson, responseChunks, checkEnvelope } from './deepterm-http.js';
import { log } from './deepterm-log.js';
import { DeepTermError } from './types.js';
import type { DeepSeekApiResponse, ChatSession, ChatMessage, PowChallenge, UserProfile } from './types.js';

const base = 'https://chat.deepseek.com/api/v0';

function api<T>(token: string, path: string, body?: unknown): Promise<DeepSeekApiResponse<T>> {
    return requestJson(`${base}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { ...headers(token), 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
}

export async function getCurrentProfile(token: string): Promise<DeepSeekApiResponse<UserProfile>> {
    log('auth');
    const result = await api<UserProfile>(token, '/users/current');
    const profile = result.data?.biz_data;
    if (!profile || typeof profile.email !== 'string' || !profile.chat ||
        typeof profile.chat.is_muted !== 'number') throw new DeepTermError('unexpected');
    return result;
}

export async function createChatSession(token: string): Promise<DeepSeekApiResponse<ChatSession>> {
    const result = await api<ChatSession>(token, '/chat_session/create', { character_id: null });
    if (typeof result.data?.biz_data?.id !== 'string') throw new DeepTermError('unexpected');
    return result;
}

export function deleteChatSession(token: string, id: string): Promise<DeepSeekApiResponse> {
    return api(token, '/chat_session/delete', { chat_session_id: id });
}

export async function fetchAllChatSessions(token: string): Promise<DeepSeekApiResponse<{ chat_sessions: ChatSession[] }>> {
    const result = await api<{ chat_sessions: ChatSession[] }>(token, '/chat_session/fetch_page');
    if (!Array.isArray(result.data?.biz_data?.chat_sessions)) throw new DeepTermError('unexpected');
    return result;
}

export async function generatePowHeader(token: string, sessionId: string, targetPath: string): Promise<string> {
    const result = await api<{ challenge: PowChallenge }>(token, '/chat/create_pow_challenge', { target_path: targetPath });
    const challenge = result.data?.biz_data?.challenge;
    if (!challenge) throw new DeepTermError('unexpected');
    const start = Date.now();
    let answer: number;
    try { answer = await solve(challenge); } catch { throw new DeepTermError('unexpected'); }
    log('pow', { ms: Date.now() - start,
        algorithm: challenge.algorithm === 'sha256' ? 'sha256' : 'DeepSeekHashV1' });
    return Buffer.from(JSON.stringify({ ...challenge, answer, target_path: targetPath })).toString('base64');
}

export async function fetchHistoryMessages(token: string, id: string): Promise<DeepSeekApiResponse<{ chat_messages: ChatMessage[] }>> {
    const result = await api<{ chat_messages: ChatMessage[] }>(token, `/chat/history_messages?chat_session_id=${encodeURIComponent(id)}`);
    if (!Array.isArray(result.data?.biz_data?.chat_messages)) throw new DeepTermError('unexpected');
    return result;
}

export async function* completion(token: string, prompt: string, sessionId: string, parentMessageId: number | null,
    stream = true, search = true, thinking = false, fileIds: string[] = [], modeltype = 'default'): AsyncGenerator<string> {
    const pow = await generatePowHeader(token, sessionId, '/api/v0/chat/completion');
    let buffer = '';
    let full = '';
    const parse = (line: string): string => {
        if (!line.startsWith('data:')) return '';
        const text = line.slice(5).trim();
        if (!text || text === '[DONE]') return '';
        let json: Record<string, any>;
        try { json = JSON.parse(text); } catch { throw new DeepTermError('unexpected'); }
        checkEnvelope(json);
        return typeof json.v === 'string' && !['SEARCHING', 'FINISHED', 'ANSWER'].includes(json.v) ? json.v : '';
    };
    for await (const chunk of responseChunks(`${base}/chat/completion`, {
        method: 'POST',
        headers: { ...headers(token), 'content-type': 'application/json', 'x-ds-pow-response': pow,
            referer: `https://chat.deepseek.com/a/chat/s/${sessionId}` },
        body: JSON.stringify({ chat_session_id: sessionId, parent_message_id: parentMessageId, prompt,
            ref_file_ids: fileIds, thinking_enabled: thinking, search_enabled: search, model_type: modeltype }),
    })) {
        buffer += chunk;
        if (buffer.includes('challenge-platform') || buffer.trimStart().startsWith('<')) throw new DeepTermError('blocked');
        if (buffer.trimStart().startsWith('{')) continue;
        let end: number;
        while ((end = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, end).replace(/\r$/, '');
            buffer = buffer.slice(end + 1);
            const value = parse(line);
            if (stream) { if (value) yield value; } else full += value;
        }
    }
    if (buffer.trimStart().startsWith('{')) {
        let json: unknown;
        try { json = JSON.parse(buffer); } catch { throw new DeepTermError('unexpected'); }
        checkEnvelope(json);
        throw new DeepTermError('unexpected');
    }
    const tail = parse(buffer);
    if (stream) { if (tail) yield tail; } else yield full + tail;
}
