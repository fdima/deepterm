// CLI в дочернем процессе, без сети. Запуск: npm test.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
let failed = 0, count = 0;
function check(name, actual, expected) { count++; const ok = actual === expected; if (!ok) failed++; console.log(`${ok ? 'OK' : 'FAIL'} ${name}`); }
const entry = resolve('src/deepterm.ts');
const dir = mkdtempSync('/tmp/opencode/cli-');
try {
    const env = { ...process.env }; delete env.DEEPSEEK_TOKEN;
    const run = args => spawnSync(process.execPath, ['--no-env-file', entry, ...args], { cwd: dir, env, encoding: 'utf8', timeout: 5000, input: '' });
    const help = run(['--help']);
    check('Справка без токена', help.status, 0);
    check('Справка содержит auth', help.stdout.includes('--auth'), true);
    const missing = run(['-p', 'тест']);
    check('Нет токена — код 1', missing.status, 1);
    check('Нет токена — понятное сообщение', missing.stderr.includes('Отсутствует токен'), true);
    check('Ошибка не загрязняет stdout', missing.stdout, '');
    const auth = run(['--auth']);
    check('Мастер не ждёт pipe', auth.status, 1);
} finally { rmSync(dir, { recursive: true }); }
console.log(`Проверок: ${count}; ошибок: ${failed}`);
process.exitCode = failed ? 1 : 0;
