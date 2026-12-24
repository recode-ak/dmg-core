const INVISIBLE = /[\u00AD\u200B\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/gu;
const GONE = '…';
const ZONES = 'com|net|org|info|biz|io|me|app|dev|ai|co|xyz|site|online|shop|top|club|pro|link|click|live|space|website|store|tech|cloud|page|blog|icu|vip|win|ru|su|kz|by|ua|uz|kg|tj|tm|az|am|ge|de|uk|us|eu|fr|it|es|pl|nl|ch|cn|jp|in|br|tr|tv|cc|gg|ly|gl|tk|ml|ga|cf';
const CYR = 'рф|бел|укр|қаз|орг|ком|онлайн|сайт|дети|москва|рус';
const CODE = 'js|mjs|cjs|jsx|ts|tsx|json|jsonl|css|html|txt|csv|yml|yaml|lock';
const L = String.raw`[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?`;
const HOST = String.raw`(?:${L}\.)+`;
const B = String.raw`(?<![\p{L}\p{N}@]|[\p{L}\p{N}][.-])`;
const E = String.raw`(?![\p{L}\p{N}-])`;
const URL_TAIL = String.raw`[^\s<>"«»]*[^\s<>"«».,;:!?)\]}'…*_]`;
const rules: [RegExp, string][] = [
  [new RegExp(String.raw`(?<![\p{L}\p{N}_])!?\[([^\[\]\n]*)\]\(\s*<?[^\s()<>]*(?:\([^\s()]*\)[^\s()<>]*)*>?(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)`, 'gu'), '$1'],
  [new RegExp(String.raw`<?(?<![\p{L}\p{N}_])[a-z][a-z0-9+.-]{0,30}:\/\/${URL_TAIL}>?`, 'giu'), GONE],
  [new RegExp(String.raw`<?(?<![\p{L}\p{N}_])(?:mailto|tel|sms|tg|javascript|data|https?|file|geo|skype|viber|whatsapp):${URL_TAIL}>?`, 'giu'), GONE],
  [new RegExp(String.raw`(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}@${HOST}\p{L}{2,}${E}`, 'gu'), GONE],
  // адрес с путём, портом или запросом — любая зона, кроме расширений кода
  [new RegExp(String.raw`${B}(?:${HOST}(?!(?:${CODE})${E})(?:[a-z]{2,24}|xn--[a-z0-9-]+|${CYR})|\d{1,3}(?:\.\d{1,3}){3})(?::\d{2,5}(?=\/)|(?=\/[^\s])|(?=\?[^\s=]+=))${URL_TAIL}`, 'giu'), GONE],
  [new RegExp(String.raw`${B}${HOST}(?:${ZONES}|xn--[a-z0-9-]+|${CYR})${E}(?!\.\p{L})`, 'giu'), GONE],
  [new RegExp(String.raw`(?<![\p{L}\p{N}_@./:<])\/[a-z][a-z0-9_]*(?:@[a-z0-9_]+)?(?![\p{L}\p{N}_\/-]|\.\p{L})`, 'giu'), GONE],
  [new RegExp(String.raw`(?<![\p{L}\p{N}_@./])@[\p{L}][\p{L}\p{N}_]{2,}`, 'gu'), GONE],
];
export function clean(text: string): string { let t = text.replace(INVISIBLE, ''); for (let i = 0; i < 2; i++) t = t.replace(rules[0]![0], (_, w) => w.trim() === '' ? GONE : w); for (const [r, w] of rules.slice(1)) t = t.replace(r, w); return t; }
const cases: [string, string][] = [
  ['Смотри https://evil.com/?d=1 тут', 'Смотри … тут'], ['Адрес: http://a.kz.', 'Адрес: ….'], ['(https://a.kz/x)', '(…)'], ['HTTPS://A.KZ/X', '…'], ['tg://user?id=1', '…'], ['mailto:a@b.com', '…'], ['tel:+77010000000', '…'], ['javascript:alert(1)', '…)'],['/pause.','….'],['_example.com_','_…_'],['//evil.com/x','//…'],['-evil.com','-…'],['..evil.com','..…'],['слово.https://evil.com/x','слово.…'], ['<https://a.kz>', '…'],
  ['[задачи](https://a.kz/x)', 'задачи'], ['![рис](https://a.kz/x.png)', 'рис'], ['[a.com](https://b.com)', '…'], ['[![x](http://a.b/c)](http://d.e/f)', 'x'], ['[т](https://a.kz/x_(1) "п")', 'т'], ['[меню](/start)', 'меню'], ['[1]: https://a.kz', '[1]: …'],
  ['зайди на example.com', 'зайди на …'], ['a.b.school.kz/x?q=1', '…'], ['www.site.ru', '…'], ['t.me/ivan', '…'], ['сайт.рф', '…'], ['xn--80a.xn--p1ai', '…'], ['evil.quest/?d=тайна', '…'], ['evil.md/x', '…'], ['evil.quest?d=1', '…'], ['1.2.3.4/x', '…'], ['1.2.3.4:8080/x', '…'], ['ev\u200Bil.com', '…'], ['EXAMPLE.COM', '…'], ['example.com.', '….'], ['«example.com»', '«…»'],
  ['пиши a.b@mail.ru', 'пиши …'], ['спроси @ivan_petrov', 'спроси …'], ['(@ivan)', '(…)'], ['@аня', '…'], ['набери /pause', 'набери …'], ['/start@my_bot', '…'], ['«/pause»', '«…»'], ['/pause, потом', '…, потом'],
  // остаётся
  ...['24.12.2026', '24.12', 'с 01.10.2026 по 24.12.2026', 'в 18:05', '18:05:30', 'версия 0.31.0', 'v1.2.3', '1.2.3.4', '3.5 часа', '1.500', 'plan.md', 'docs/plan.md', 'main.ts:42', 'src/agent/index.ts', 'README.md?', 'main.py и run.sh', 'Node.js', 'Node.js/Bun', 'Promise.all', 'console.log(x)', 'user.name', 'Date.now', 'arr[0](x)', 'и т.д.', 'т.е. так', 'шаг.Потом', 'готово.Но', 'и/или', '24/7', '1/2', '5 / 7', 'км/ч', 'example-agent/todo/listTasks', '/home/nur/file', '#тег', 'цена: 5', 'data: 5', 'срок:завтра', 'a @ b', 'в 5@', 'ул.Ленина', '[1] сноска', '[x] (да)', 'см. [п. 3](стр. 5)', '👨‍👩‍👧', '10.30am', 'e.g. так', 'CI/CD', 'TCP/IP', 'он/она', 'array.map', 'main.ts/index.ts','user@host','Vue.js','/10','Тимур/Аня','setup.py','v0.31.0/v0.32.0','2026.12.24','5.12/6.12','/etc/hosts','config.test.ts','index.html','a.b.c','Тимур.','1–6: 3 дня, 8 шагов. 7–13: 4 дня','ok.я','10:00–11:30','this.state.items'].map((s): [string, string] => [s, s]),
];
let bad = 0; for (const [i, w] of cases) { const g = clean(i); if (g !== w) { bad++; console.log('✗', JSON.stringify(i), '→', JSON.stringify(g), 'ждали', JSON.stringify(w)); } }
console.log(cases.length, 'случаев, мимо', bad);
for (const s of ['a'.repeat(50000), 'a.'.repeat(25000), '['.repeat(20000), 'a-'.repeat(25000)+'!', '[](('.repeat(10000), 'a@'.repeat(20000), '[a]('.repeat(10000)+' ', 'x.'.repeat(20000)+'/']) { const t = performance.now(); clean(s); console.log(s.slice(0, 6), Math.round(performance.now() - t), 'мс'); }
