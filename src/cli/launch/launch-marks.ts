import type { LaunchPart } from '../../gen/launch-provider.types';

/** Член объекта JSON в тексте: ключ, начало ключа, границы значения */
type Member = {
  readonly key: string;
  readonly keyStart: number;
  readonly valueStart: number;
  readonly valueEnd: number;
};

/**
 * Метки частей `launch.done` в тексте `.dmg/config.json`: правка на месте —
 * меняется только массив меток (или дописывается ключ), остальной текст
 * байт-в-байт, чтобы форма файла у продукта (форматтер, порядок ключей)
 * не менялась. Текст — разобранная `ProjectConfig` настройка: JSON-объект,
 * `launch` — объект.
 * @see src/cli/launch/launch-marks.test.ts
 */
export class LaunchMarks {
  private constructor(private readonly text: string) {}

  /** Текст настройки с метками `done` в порядке списка */
  static write(text: string, done: readonly LaunchPart[]): string {
    return new LaunchMarks(text).write(done);
  }

  private write(done: readonly LaunchPart[]): string {
    const list = `[${done.map((part) => `"${part}"`).join(', ')}]`;
    const eol = this.text.includes('\r\n') ? '\r\n' : '\n';
    const root = this.skip(0);
    const { members, close } = this.members(root);
    const launch = members.find(({ key }) => key === 'launch');
    if (launch === undefined) {
      const section = `"launch": { "done": ${list} }`;
      const last = members.at(-1);
      if (last === undefined) {
        return this.splice(root, close + 1, `{${eol}  ${section}${eol}}`);
      }
      return this.splice(
        last.valueEnd,
        last.valueEnd,
        `,${this.gap(root, members[0] ?? last, eol)}${section}`,
      );
    }
    const inner = this.members(launch.valueStart).members;
    const marks = inner.find(({ key }) => key === 'done');
    if (marks !== undefined) {
      return this.splice(marks.valueStart, marks.valueEnd, list);
    }
    const first = inner[0];
    if (first === undefined) {
      return this.splice(
        launch.valueStart,
        launch.valueEnd,
        `{ "done": ${list} }`,
      );
    }
    const ws = this.text.slice(launch.valueStart + 1, first.keyStart);
    return this.splice(first.keyStart, first.keyStart, `"done": ${list},${ws}`);
  }

  /**
   * Разделитель перед новым членом корня: конец строки файла и отступ первого
   * ключа или пробел — у корня в одну строку
   */
  private gap(open: number, first: Member, eol: string): string {
    const head = this.text.slice(open + 1, first.keyStart);
    const line = head.lastIndexOf('\n');
    return line < 0 ? ' ' : `${eol}${head.slice(line + 1)}`;
  }

  private splice(from: number, to: number, put: string): string {
    return this.text.slice(0, from) + put + this.text.slice(to);
  }

  /** Члены объекта, открытого `{` в `open`, и индекс его `}` */
  private members(open: number): { members: Member[]; close: number } {
    const members: Member[] = [];
    let at = this.skip(open + 1);
    while (this.text[at] !== '}') {
      const keyEnd = this.stringEnd(at);
      const key = JSON.parse(this.text.slice(at, keyEnd)) as string;
      const valueStart = this.skip(this.skip(keyEnd) + 1);
      const valueEnd = this.valueEnd(valueStart);
      members.push({ key, keyStart: at, valueStart, valueEnd });
      at = this.skip(valueEnd);
      if (this.text[at] === ',') at = this.skip(at + 1);
    }
    return { members, close: at };
  }

  /** Конец значения с началом `at`: строка, объект, массив или литерал */
  private valueEnd(at: number): number {
    const char = this.text[at];
    if (char === '"') return this.stringEnd(at);
    if (char === '{' || char === '[') {
      let depth = 0;
      let i = at;
      while (i < this.text.length) {
        const c = this.text[i];
        if (c === '"') {
          i = this.stringEnd(i);
          continue;
        }
        if (c === '{' || c === '[') depth++;
        if (c === '}' || c === ']') depth--;
        i++;
        if (depth === 0) return i;
      }
      return i;
    }
    let i = at;
    while (i < this.text.length && !/[\s,}\]]/.test(this.text[i] ?? '')) i++;
    return i;
  }

  /** Индекс после закрывающей кавычки строки, открытой в `at` */
  private stringEnd(at: number): number {
    let i = at + 1;
    while (i < this.text.length && this.text[i] !== '"') {
      i += this.text[i] === '\\' ? 2 : 1;
    }
    return i + 1;
  }

  /** Первый не пробельный символ с `at` */
  private skip(at: number): number {
    let i = at;
    while (i < this.text.length && /\s/.test(this.text[i] ?? '')) i++;
    return i;
  }
}
