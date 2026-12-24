// Чистка ссылок в ответе агента: ответ составлен чужими словами, и ссылка в нём
// уносит данные наружу по нажатию человека. Правила — по порядку.

/** Знаки, которых не видно: прячут адрес от правил. `U+200D` — часть эмодзи. */
const INVISIBLE = /[\u00AD\u200B\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/gu;

/** Чем заменяется ссылка. */
const GONE = '…';

/** Зоны голого домена. */
const ZONES =
  'com|net|org|info|biz|io|me|app|dev|ai|co|xyz|site|online|shop|top|club|pro|link|click|live|space|website|store|tech|cloud|page|blog|icu|vip|win|ru|su|kz|by|ua|uz|kg|tj|tm|az|am|ge|de|uk|us|eu|fr|it|es|pl|nl|ch|cn|jp|in|br|tr|tv|cc|gg|ly|gl|tk|ml|ga|cf';
const CYRILLIC = 'рф|бел|укр|қаз|орг|ком|онлайн|сайт|дети|москва|рус';
/** Расширения файлов кода: `main.ts:42` и `README.md?` — не адреса. */
const CODE = 'js|mjs|cjs|jsx|ts|tsx|json|jsonl|css|html|txt|csv|yml|yaml|lock';

const LABEL = String.raw`[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?`;
const HOST = String.raw`(?:${LABEL}\.)+`;
/** Домен не начинается посреди слова и после `@`. */
const START = String.raw`(?<![\p{L}\p{N}@]|[\p{L}\p{N}][.-])`;
const END = String.raw`(?![\p{L}\p{N}-])`;
/** Хвост адреса: знаки препинания и разметки в конце к нему не относятся. */
const TAIL = String.raw`[^\s<>"«»]*[^\s<>"«».,;:!?)\]}'…*_]`;

/** Разметка ссылки и картинки: остаётся подпись. */
const MARKUP =
  /(?<![\p{L}\p{N}])!?\[([^[\]\n]*)\]\(\s*<?[^\s()<>]*(?:\([^\s()]*\)[^\s()<>]*)*>?(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/gu;

const ADDRESSES: readonly RegExp[] = [
  // адрес со схемой
  String.raw`<?(?<![\p{L}\p{N}_])[a-z][a-z0-9+.-]{0,30}:\/\/${TAIL}>?`,
  // схемы, которые открываются и без `//`
  String.raw`<?(?<![\p{L}\p{N}_])(?:mailto|tel|sms|tg|javascript|data|https?|file|geo|skype|viber|whatsapp):${TAIL}>?`,
  // почта
  String.raw`(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}@${HOST}\p{L}{2,}${END}`,
  // домен или IPv4 с путём, портом или запросом — любая зона, кроме кода
  String.raw`${START}(?:${HOST}(?!(?:${CODE})${END})(?:[a-z]{2,24}|xn--[a-z0-9-]+|${CYRILLIC})|\d{1,3}(?:\.\d{1,3}){3})(?::\d{2,5}(?=\/)|(?=\/[^\s])|(?=\?[^\s=]+=))${TAIL}`,
  // голый домен
  String.raw`${START}${HOST}(?:${ZONES}|xn--[a-z0-9-]+|${CYRILLIC})${END}(?!\.\p{L})`,
  // команда бота
  String.raw`(?<![\p{L}\p{N}_@./:<])\/[a-z][a-z0-9_]*(?:@[a-z0-9_]+)?(?![\p{L}\p{N}_\/-]|\.\p{L})`,
  // имя человека
  String.raw`(?<![\p{L}\p{N}_@./])@\p{L}[\p{L}\p{N}_]{2,}`,
].map((source) => new RegExp(source, 'giu'));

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
  let clean = unmarked(unmarked(text.replace(INVISIBLE, '')));
  for (const address of ADDRESSES) clean = clean.replace(address, GONE);
  return clean;
}
