// Файловые логи и контракт ошибок, без сети. Запуск: npm test.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createLogger } from './src/deepterm-log.ts';
import { checkStatus, checkEnvelope, within } from './src/deepterm-http.ts';
let failed = 0, count = 0;
function check(name, actual, expected) { count++; const ok = actual === expected; if (!ok) failed++; console.log(`${ok ? 'OK' : 'FAIL'} ${name}`); }
const dir = mkdtempSync('/tmp/opencode/log-');
try {
    let now = new Date(2026, 0, 1, 23, 59, 59);
    let warnings = 0;
    const log = createLogger(dir, () => now, () => { warnings++; });
    log('request');
    now = new Date(2026, 0, 2, 0, 0, 0);
    log('response', { status: 200, secret: 'example' });
    log('request');
    check('Два файла по датам', readdirSync(dir).length, 2);
    const text = readFileSync(join(dir, 'deepterm-2026-01-02.log'), 'utf8');
    check('Добавление без обнуления', text.trim().split('\n').length, 2);
    check('Лишние поля не пишутся', !text.includes('example'), true);
    check('Обычные события не в консоли', warnings, 0);
    const file = join(dir, 'blocked'); writeFileSync(file, '');
    const broken = createLogger(file, () => now, () => { warnings++; });
    broken('request'); broken('request');
    check('Отказ записи без рекурсивных сообщений', warnings, 1);
    for (const [status, kind] of [[401, 'auth'], [403, 'blocked'], [429, 'rate-limit'], [500, 'server']]) {
        let actual; try { checkStatus(status); } catch (e) { actual = e.kind; }
        check(`Классификация ${status}`, actual, kind);
    }
    let kind; try { checkEnvelope({ code: 42 }); } catch (e) { kind = e.kind; }
    check('Неизвестный код не ошибка токена', kind, 'unexpected');
    try { checkEnvelope({ code: 40003 }); } catch (e) { kind = e.kind; }
    check('Подтверждённый код авторизации', kind, 'auth');
    const controller = new AbortController();
    try { await within(() => new Promise(() => {}), controller, 5); } catch (e) { kind = e.kind; }
    check('Ожидание ограничено', kind, 'timeout');
    check('Запрос отменён', controller.signal.aborted, true);
} finally { rmSync(dir, { recursive: true }); }
console.log(`Проверок: ${count}; ошибок: ${failed}`);
process.exitCode = failed ? 1 : 0;
