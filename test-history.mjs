// Выбор и отображение истории, без сети. Запуск: npm test.
import { lastMessage, messageText, historyBlock } from './src/deepterm-history.ts';
let count = 0, failed = 0;
function check(name, actual, expected) {
    count++;
    const ok = actual === expected;
    if (!ok) failed++;
    console.log(`${ok ? 'OK' : 'FAIL'} ${name}`);
    if (!ok) console.log(`Ожидалось: ${JSON.stringify(expected)}; получено: ${JSON.stringify(actual)}`);
}
const user = { message_id: 1, role: 'USER', fragments: [{ type: 'REQUEST', content: 'Вопрос' }] };
const answer = { message_id: 2, role: 'ASSISTANT', fragments: [
    { type: 'THINK', content: 'служебное' }, { type: 'RESPONSE', content: 'Первая\n' },
    { type: 'RESPONSE', content: 'Вторая' }, { type: 'TIP', content: 'подсказка' },
] };
check('Пустая история', lastMessage([]), null);
check('Одно сообщение', lastMessage([user]), user);
check('Последнее сообщение ассистента', lastMessage([user, answer]), answer);
check('Последнее сообщение пользователя', lastMessage([answer, user]), user);
check('Фрагменты и переносы без служебных данных', messageText(answer), 'Первая\nВторая');
check('Текст запроса', messageText(user), 'Вопрос');
check('Совместимость с content', messageText({ message_id: 3, content: 'Текст' }), 'Текст');
const empty = { message_id: 3, role: 'ASSISTANT', fragments: [{ type: 'TOOL_OPEN' }] };
check('Нет подмены пустого последнего сообщения', lastMessage([answer, empty]).message_id, 3);
check('Пустая история обозначена', historyBlock(null).includes('пока нет сообщений'), true);
check('Нетекстовое сообщение обозначено', historyBlock(empty).includes('нет текстового содержимого'), true);
check('Роль и полный текст', historyBlock(answer).includes('(Ассистент):\nПервая\nВторая\n'), true);
let kind;
try { lastMessage([{ fragments: [] }]); } catch (error) { kind = error.kind; }
check('Повреждённый родитель — ошибка', kind, 'unexpected');
console.log(`Проверок: ${count}; ошибок: ${failed}`);
process.exitCode = failed ? 1 : 0;
