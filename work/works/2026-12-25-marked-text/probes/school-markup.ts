// Какая разметка есть в текстах уроков школы. Только чтение:
// bun <этот файл> <open-school>/data/courses/steps.json
const steps: Record<string, unknown>[] = Object.values(
  JSON.parse(await Bun.file(Bun.argv[2] ?? '').text()),
);
const MARKS: Record<string, RegExp> = {
  заголовок: /^#{1,6} /m,
  жирный: /\*\*[^*\n]+\*\*/,
  курсив: /(^|[^*\w])[*_][^*_\n]+[*_](?![*\w])/m,
  зачёркнутый: /~~.+?~~/,
  'строчный код': /`[^`\n]+`/,
  'блок кода': /^```/m,
  список: /^\s*[-*] /m,
  'список с номерами': /^\s*\d+\. /m,
  цитата: /^> /m,
  ссылка: /\[[^\]]+\]\([^)]+\)/,
  картинка: /!\[/,
  таблица: /^\|.+\|$/m,
};
const strings = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(strings)
      : [];
for (const kind of new Set(steps.map((step) => String(step.kind)))) {
  const texts = steps
    .filter((step) => String(step.kind) === kind)
    .map((step) => strings(step.content).join('\n'));
  const found = Object.entries(MARKS).map(
    ([name, mark]) => `${name} ${texts.filter((t) => mark.test(t)).length}`,
  );
  const longest = Math.max(...texts.map((t) => t.length));
  console.log(`${kind}: шагов ${texts.length}, длиннейший ${longest}; ${found.join(', ')}`);
}
