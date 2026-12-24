// Чистка ссылок в ответе агента: ответ составлен чужими словами, и ссылка в нём
// уносит данные наружу по нажатию человека. Правила — по порядку.

/**
 * Знаки, которых не видно или которые клиент выбрасывает: прячут адрес от
 * правил. `U+200D` — часть эмодзи, `U+030A` живёт в буквах.
 */
const INVISIBLE =
  /\u00AD|[\u200B\u200C\u200E\u200F]|[\u2060\uFEFF\u202A-\u202E\u2066-\u2069]|\u0333|\u033F/gu;

/** Разделители строк: выбрось их — слова слипнутся. */
const SEPARATORS = /[\u2028\u2029]/gu;

/** Чем заменяется ссылка. */
const GONE = '…';

/** Зоны голого домена. */
const ZONES =
  'com|net|org|info|biz|io|me|app|dev|ai|co|xyz|site|online|shop|top|club|pro|link|click|live|space|website|store|tech|cloud|page|blog|icu|vip|win|ru|su|kz|by|ua|uz|kg|tj|tm|az|am|ge|de|uk|us|eu|fr|it|es|pl|nl|ch|cn|jp|in|br|tr|tv|cc|gg|ly|gl|tk|ml|ga|cf';
const CYRILLIC =
  'рф|бел|укр|қаз|срб|бг|мон|орг|ком|онлайн|сайт|дети|москва|рус';
/** Зоны-слова: «т.к.дети» и «Готово.Сайт» — речь, а не адрес. */
const WORD_ZONE = /^(?:орг|ком|онлайн|сайт|дети|москва|рус)$/iu;
/** Зоны не латиницей и не кириллицей — любые, но только с путём. */
const OTHER_ZONE = String.raw`(?![\p{Script=Latin}\p{Script=Cyrillic}])\p{L}[\p{L}\p{M}]{1,23}`;
/** Расширения файлов кода: `main.ts:42` и `README.md?` — не адреса. */
const CODE = 'js|mjs|cjs|jsx|ts|tsx|json|jsonl|css|html|txt|csv|yml|yaml|lock';

/** Метка домена — не длиннее 63 знаков: без предела `a--a--…` квадратичен. */
const LABEL = String.raw`[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?`;
const HOST = String.raw`(?:${LABEL}\.)+`;
/**
 * Домен не начинается посреди слова и после `@`; дефисы в слове — тоже его
 * часть: иначе цепочка `a.cc--a.cc--…` разбирается с каждого звена заново.
 */
const START = String.raw`(?<![\p{L}\p{N}@]|[\p{L}\p{N}](?:\.|-{1,62}))`;
const END = String.raw`(?![\p{L}\p{N}-])`;
/** Хвост адреса: знаки препинания и разметки в конце к нему не относятся. */
const TAIL = String.raw`[^\s<>"«»]*[^\s<>"«».,;:!?)\]}'…*_]`;

/**
 * Разметка ссылки и картинки: остаётся подпись. Пробелы — с пределом: два
 * соседних повтора без него квадратичны.
 */
const MARKUP =
  /(?<![\p{L}\p{N}])!?\[([^[\]\n]*)\]\(\s{0,8}<?[^\s()<>]*(?:\([^\s()]*\)[^\s()<>]*)*>?(?:\s{1,8}(?:"[^"\n]*"|'[^'\n]*'))?\s{0,8}\)/gu;

/** Домен без пути, порта и запроса. */
const BARE_DOMAIN = new RegExp(
  String.raw`${START}${HOST}(?:${ZONES}|xn--[a-z0-9-]+|${CYRILLIC})${END}(?!\.\p{L})`,
  'giu',
);

const rule = (source: string) => new RegExp(source, 'giu');

const ADDRESSES: readonly RegExp[] = [
  // адрес со схемой: перед ней — что угодно
  rule(String.raw`<?[a-z][a-z0-9+.-]{0,30}:\/\/${TAIL}>?`),
  // схемы, которые открываются и без `//`
  rule(
    String.raw`<?(?<![\p{L}\p{N}])(?:mailto|tel|sms|tg|javascript|data|https?|file|geo|skype|viber|whatsapp):${TAIL}>?`,
  ),
  // почта
  rule(
    String.raw`(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@${HOST}\p{L}{2,}${END}`,
  ),
  // домен или IPv4 с путём, портом, `?` или `#` — любая зона, кроме кода
  rule(
    String.raw`${START}(?:${HOST}(?!(?:${CODE})${END})(?:[a-z]{2,24}|xn--[a-z0-9-]+|${CYRILLIC}|${OTHER_ZONE})|\d{1,3}(?:\.\d{1,3}){3})(?::\d{2,5}(?=\/)|(?=\/[^\s])|(?=[?#][^\s]))${TAIL}`,
  ),
  BARE_DOMAIN,
  // команда бота
  rule(
    String.raw`(?<![\p{L}\p{N}_@./:<])\/[a-z][a-z0-9_]*(?:@[a-z0-9_]+)?(?![\p{L}\p{N}_\/-]|\.\p{L})`,
  ),
  // имя человека
  rule(String.raw`(?<![\p{L}\p{N}_@./])@\p{L}[\p{L}\p{N}_]{2,}`),
];

/**
 * Похожее на домен, что в речи не адрес: `ASP.NET`, зона-слово с заглавной
 * после одного слова (`Готово.Сайт`) и после сокращения (`т.к.дети`).
 */
function isProse(domain: string): boolean {
  if (domain.toLowerCase() === 'asp.net') return true;
  const words = domain.split('.');
  const zone = words.pop() ?? '';
  if (!WORD_ZONE.test(zone)) return false;
  // Поддомен уносит данные, а регистр в адресе не важен: `тайна.evil.Сайт`.
  if (words.every((word) => word.length <= 2)) return true;
  return words.length === 1 && zone.charAt(0) !== zone.charAt(0).toLowerCase();
}

/**
 * Текст без ссылок: адреса, почта, команды и имена — `…`, у разметки остаётся
 * подпись. Редкое ложное (`Socket.IO`) принято.
 * @see src/agent/app/link-cleaner.test.ts
 */
export function cleanLinks(text: string): string {
  const unmarked = (marked: string) =>
    marked.replace(MARKUP, (_, label: string) =>
      label.trim() === '' ? GONE : label,
    );
  // Дважды: картинка бывает вложена в ссылку.
  const shown = text.replace(SEPARATORS, '\n').replace(INVISIBLE, '');
  let clean = unmarked(unmarked(shown));
  for (const address of ADDRESSES) {
    clean = clean.replace(address, (found) =>
      address === BARE_DOMAIN && isProse(found) ? found : GONE,
    );
  }
  return clean;
}
