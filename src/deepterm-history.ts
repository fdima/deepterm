import { DeepTermError, type ChatMessage } from './types.js';

export function lastMessage(messages: ChatMessage[]): ChatMessage | null {
    if (!Array.isArray(messages)) throw new DeepTermError('unexpected');
    const message = messages.at(-1);
    if (message === undefined) return null;
    if (!message || !Number.isSafeInteger(message.message_id) || message.message_id <= 0) {
        throw new DeepTermError('unexpected');
    }
    return message;
}

export function messageText(message: ChatMessage): string {
    if (Array.isArray(message.fragments)) {
        return message.fragments
            .filter(fragment => fragment && ['REQUEST', 'RESPONSE'].includes(fragment.type) && typeof fragment.content === 'string')
            .map(fragment => fragment.content).join('');
    }
    return typeof message.content === 'string' ? message.content : '';
}

export function historyBlock(message: ChatMessage | null): string {
    const separator = '━'.repeat(60);
    if (!message) return `В этой сессии пока нет сообщений.\n${separator}\n`;
    const role = message.role === 'USER' ? 'Пользователь' : message.role === 'ASSISTANT' ? 'Ассистент' : message.role;
    const text = messageText(message);
    return `Последнее сообщение${role ? ` (${role})` : ''}:\n${text.trim() ? text : 'В последнем сообщении нет текстового содержимого.'}\n${separator}\n`;
}
