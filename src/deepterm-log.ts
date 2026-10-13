import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

// Только фиксированные события и числовые метрики: произвольные строки не принимаются.
const events = {
    request: 'Запрос к DeepSeek', response: 'Ответ DeepSeek', pow: 'Решение PoW',
    stream: 'Завершение потока', upload: 'Загрузка файла', fileReady: 'Файл обработан',
    interactive: 'Интерактивный режим', prompt: 'Одноразовый запрос', pipe: 'Ввод из потока',
    auth: 'Проверка авторизации', saved: 'Токен сохранён', error: 'Ошибка операции',
    debug: 'Подробная диагностика', warning: 'Предупреждение операции',
} as const;
export type LogEvent = keyof typeof events;
export type Metrics = { status?: number; code?: number; ms?: number; chunks?: number; bytes?: number;
    endpoint?: 'profile' | 'sessions' | 'history' | 'pow' | 'completion' | 'upload' | 'files';
    method?: 'GET' | 'POST'; algorithm?: 'sha256' | 'DeepSeekHashV1' };

export function createLogger(directory = join(process.cwd(), 'logs'), now = () => new Date(),
    stderr = (text: string) => process.stderr.write(text)) {
    let warned = false;
    return (event: LogEvent, metrics: Metrics = {}) => {
        if (event === 'debug' && process.env.DEBUG !== '1') return;
        const date = now();
        const pad = (n: number) => String(n).padStart(2, '0');
        const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
        const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
        const values = (['status', 'code', 'ms', 'chunks', 'bytes'] as const)
            .filter(key => typeof metrics[key] === 'number' && Number.isFinite(metrics[key]))
            .map(key => `${key}=${metrics[key]}`).join(' ');
        const safe = [
            ['endpoint', metrics.endpoint, ['profile', 'sessions', 'history', 'pow', 'completion', 'upload', 'files']],
            ['method', metrics.method, ['GET', 'POST']],
            ['algorithm', metrics.algorithm, ['sha256', 'DeepSeekHashV1']],
        ].filter(([, value, allowed]) => typeof value === 'string' && (allowed as string[]).includes(value))
            .map(([key, value]) => `${key}=${value}`).join(' ');
        try {
            mkdirSync(directory, { recursive: true, mode: 0o700 });
            appendFileSync(join(directory, `deepterm-${day}.log`),
                `[${day} ${time}] [${event === 'error' ? 'error' : event === 'warning' ? 'warn' : event === 'debug' ? 'debug' : 'info'}] ${events[event]} ${safe} ${values}\n`, { mode: 0o600 });
            warned = false;
        } catch {
            if (!warned) stderr('Не удалось записать лог. Проверьте права и свободное место.\n');
            warned = true;
        }
    };
}
export const log = createLogger();
