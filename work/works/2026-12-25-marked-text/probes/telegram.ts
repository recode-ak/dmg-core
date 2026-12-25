// Telegram → строка → Telegram и тексты u7-dev. Только чтение: bun telegram.ts <u7-dev>
import { TextBuilder } from '../../../../../dmg-ui/packages/chat-ui/src/index';
import { TelegramText } from '../../../../../dmg-ui/packages/tg-bot/src/messenger/telegram-text';
import { fromTelegram, merged, parse, write } from './marked';
const text = 'Как мы работаем\nИдём частями, это agile — гибкий способ. Цена 2*3 и имя my_file_name.\nНаш сайт, телефон +7 700 000 00 00\nГлавное — не молчать\nСекрет и черта';
const e = (type: string, part: string, url?: string) => ({ type, offset: text.indexOf(part), length: part.length, ...(url ? { url } : {}) });
const entities = [e('bold', 'Как мы работаем'), e('italic', 'agile'), e('strikethrough', 'гибкий'), e('text_link', 'Наш сайт', 'https://u7.kz/a_(b)'), e('phone_number', '+7 700 000 00 00'), e('code', '+7 700 000 00 00'), e('blockquote', 'Главное — не молчать'), e('spoiler', 'Секрет'), e('underline', 'черта')];
const stored = write(fromTelegram(text, entities));
const back = TelegramText.of(parse(stored) as never);
console.log(stored, '\n---'); console.log(back.text === text, JSON.stringify(back.entities));

const root = `${Bun.argv[2]}/platform/domain/src/company/company/starting-texts.const.ts`;
const { STARTING_TEXTS } = await import(root);
const { marked } = await import(`${Bun.argv[2]}/frontend/reception/chat/src/shared/marked.ts`);
for (const [name, source] of Object.entries(STARTING_TEXTS) as [string, string][]) {
  // Перевод старого текста делает u7-dev: пара звёздочек в строке становится двойной.
  const moved = source.replace(/\*([^*\n]+)\*/g, '**$1**');
  const a = JSON.stringify(merged(marked(new TextBuilder(), source).build()));
  const b = JSON.stringify(merged(parse(moved)));
  const seen = parse(moved).map((p) => p.text).join('').length;
  console.log(name, 'как сейчас:', a === b, `знаков видно ${seen}, в строке ${moved.length}`, '| без перевода жирный стал бы:', [...new Set(parse(source).flatMap((p) => p.styles))].join() || 'без стилей');
}
