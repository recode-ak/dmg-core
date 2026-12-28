/**
 * Порядок импортов, как у biome (`organizeImports`): `bun:`/`node:`, пакеты,
 * относительные пути, внутри группы — по источнику. Заготовки сразу в нём,
 * чтобы biome их не правил; общий для шаблонов и вставки по маркеру.
 */

/** Источник импорта или реэкспорта (в том числе многострочного). */
const SOURCE = /^(?:import|export)\b.*\bfrom '([^']+)';$/s;

/** Ключ сортировки: группа (встроенные, пакеты, пути) и путь источника. */
type Key = [number, string];

function keyOf(statement: string): Key | undefined {
  const source = SOURCE.exec(statement.trim())?.[1];
  if (source === undefined) return undefined;
  const group = /^(?:bun|node):/.test(source)
    ? 0
    : source.startsWith('.')
      ? 2
      : 1;
  return [group, source];
}

/**
 * Ключ пути, как сравнивает biome: дальний родитель раньше ближнего
 * (каждый ведущий `../` — младший символ, `./` отбрасывается), дальше `/`
 * раньше `.`, а `.` раньше `-` (`./a/b` < `./a.facade` < `./a-b.dcs`).
 */
const pathKey = (path: string) => {
  const parents = /^(?:\.\.\/)*/.exec(path)?.[0] ?? '';
  return (
    '\u0000'.repeat(parents.length / 3) +
    path
      .slice(parents.length)
      .replace(/^\.\//, '')
      .replaceAll('/', '\u0001')
      .replaceAll('.', '\u0002')
      .replaceAll('-', '\u0003')
  );
};

function before(a: Key, b: Key): boolean {
  if (a[0] !== b[0]) return a[0] < b[0];
  return pathKey(a[1]) < pathKey(b[1]);
}

/** Строка — импорт или реэкспорт с источником */
export const isImportSource = (line: string): boolean =>
  keyOf(line) !== undefined;

/** a раньше b; undefined — у одной из строк нет источника */
export function importBefore(a: string, b: string): boolean | undefined {
  const [ka, kb] = [keyOf(a), keyOf(b)];
  return ka && kb ? before(ka, kb) : undefined;
}

/** Блок импортов в порядке biome, по одному на строку (многострочные — как есть) */
export function sortImports(statements: readonly string[]): string {
  return [...statements]
    .sort((a, b) => (importBefore(a, b) ? -1 : importBefore(b, a) ? 1 : 0))
    .join('\n');
}

/** Ширина строки форматтера biome по умолчанию — для всех шаблонов и вставок. */
export const LINE_WIDTH = 80;

/** Ключ сортировки имени импорта: `type X` — по `X`. */
const nameKey = (name: string) => name.replace(/^type /, '');

/** Куски имени, как сравнивает biome: цифры подряд — одним, прочее — по знаку. */
const chunks = (name: string): string[] => name.match(/\d+|\D/g) ?? [];

/** Место куска у biome: `_`, `$`, числа, буквы. */
const rank = (chunk: string) =>
  chunk === '_' ? 0 : chunk === '$' ? 1 : /^\d/.test(chunk) ? 2 : 3;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Порядок имён biome: по первому несовпавшему куску. Числа — короткое раньше
 * длинного; буквы — без учёта регистра, та же буква — заглавная раньше.
 */
function nameOrder(a: string, b: string): number {
  const [x, y] = [chunks(nameKey(a)), chunks(nameKey(b))];
  const at = x.findIndex((chunk, i) => chunk !== y[i]);
  if (at === -1) return x.length - y.length;
  const [p = '', q] = [x[at], y[at]];
  if (q === undefined) return 1;
  return (
    rank(p) - rank(q) ||
    (rank(p) === 2
      ? p.length - q.length
      : compare(p.toLowerCase(), q.toLowerCase())) ||
    compare(p, q)
  );
}

/** Имена импорта в порядке biome; `type` на место не влияет. */
export function sortNames(names: readonly string[]): string[] {
  return [...names].sort(nameOrder);
}

/**
 * Именованный импорт в форме biome: в одну строку до `LINE_WIDTH`, иначе —
 * по имени на строку (одно имя biome не переносит). `typeOnly` — `import
 * type`; имена — уже по порядку.
 */
export function namedImport(
  names: readonly string[],
  from: string,
  typeOnly = false,
): string {
  return named(typeOnly ? 'import type' : 'import', names, from);
}

/** Реэкспорт `export { … } from` — в той же форме, что `namedImport`. */
export function namedExport(names: readonly string[], from: string): string {
  return named('export', names, from);
}

function named(head: string, names: readonly string[], from: string): string {
  const line = `${head} { ${names.join(', ')} } from '${from}';`;
  return line.length <= LINE_WIDTH || names.length < 2
    ? line
    : `${head} {\n${names.map((n) => `  ${n},`).join('\n')}\n} from '${from}';`;
}
