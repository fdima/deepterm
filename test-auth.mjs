// Проверка авторизации и файлов настроек, без сети. Запуск: npm test.
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseToken, updatedEnv, saveToken, loadAuth } from './src/deepterm-auth.ts';
let failed = 0;
let count = 0;
function check(name, actual, expected) {
    count++;
    const ok = actual === expected;
    if (!ok) failed++;
    console.log(`${ok ? 'OK' : 'FAIL'} ${name}`);
}
const dir = mkdtempSync('/tmp/opencode/auth-');
try {
    check('Разбор JSON', parseToken('{"value":"example"}') === 'example', true);
    check('Удаление Bearer', parseToken(' Bearer example ') === 'example', true);
    let rejected = false;
    try { parseToken('abc\ndef'); } catch { rejected = true; }
    check('Переводы строк отклоняются', rejected, true);
    const original = '# настройки\r\nOTHER=1\r\nexport DEEPSEEK_TOKEN="old"\r\nDEEPSEEK_TOKEN=duplicate\r\n';
    const next = updatedEnv(original, 'example');
    check('Сохранение других строк', next.startsWith('# настройки\r\nOTHER=1\r\n'), true);
    check('Удаление дубликатов', (next.match(/DEEPSEEK_TOKEN=/g) || []).length, 1);
    check('Старые значения удалены', !next.includes('old') && !next.includes('duplicate'), true);
    const path = join(dir, '.env');
    writeFileSync(path, original);
    saveToken(path, 'example');
    check('Сохранение файла', readFileSync(path, 'utf8') === next, true);
    check('Права файла', statSync(path).mode & 0o777, 0o600);
    check('Чтение файла', loadAuth(dir, {}).token === 'example', true);
    check('Приоритет окружения', loadAuth(dir, { DEEPSEEK_TOKEN: 'external' }).source, 'environment');
    check('Многострочное старое значение удалено', !updatedEnv('DEEPSEEK_TOKEN="old\nsecret"\nX=1\n', 'example').includes('secret'), true);
    const multiline = 'OTHER="начало\nDEEPSEEK_TOKEN=часть другого значения\nконец"\n';
    check('Чужое многострочное значение сохранено', updatedEnv(multiline, 'example').startsWith(multiline), true);
    const blocked = join(dir, 'blocked'); mkdirSync(blocked);
    let storageError;
    try { saveToken(blocked, 'example'); } catch (error) { storageError = error.kind; }
    check('Отказ записи классифицирован', storageError, 'storage');
    check('После отказа нет временных файлов', readdirSync(dir).some(name => name.includes('.tmp-')), false);
} finally { rmSync(dir, { recursive: true }); }
console.log(`Проверок: ${count}; ошибок: ${failed}`);
process.exitCode = failed ? 1 : 0;
