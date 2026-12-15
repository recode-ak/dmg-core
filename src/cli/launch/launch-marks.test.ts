import { describe, expect, test } from 'bun:test';
import { LaunchMarks } from './launch-marks';

const parse = (text: string) => JSON.parse(text) as Record<string, unknown>;

describe('LaunchMarks.write — метки частей в тексте настройки', () => {
  test('секции launch нет — дописана последней строкой корня, остальное байт-в-байт', () => {
    const text =
      '{\n  "providers": ["dmg-ui"],\n  "graph": { "app": "a.ts" }\n}\n';
    expect(LaunchMarks.write(text, ['project'])).toBe(
      '{\n  "providers": ["dmg-ui"],\n  "graph": { "app": "a.ts" },\n  "launch": { "done": ["project"] }\n}\n',
    );
  });

  test('пустой корень — секция без запятой', () => {
    expect(LaunchMarks.write('{}\n', ['product'])).toBe(
      '{\n  "launch": { "done": ["product"] }\n}\n',
    );
  });

  test('launch есть, многострочная, без done — done первой строкой секции с её отступом', () => {
    const text =
      '{\n  "launch": {\n    "own": [{ "sheet": "values", "path": "a.md" }]\n  }\n}\n';
    expect(LaunchMarks.write(text, ['project', 'product'])).toBe(
      '{\n  "launch": {\n    "done": ["project", "product"],\n    "own": [{ "sheet": "values", "path": "a.md" }]\n  }\n}\n',
    );
  });

  test('launch в строку и пустая launch — done внутри фигурных скобок', () => {
    expect(
      LaunchMarks.write('{ "launch": { "own": [] } }\n', ['project']),
    ).toBe('{ "launch": { "done": ["project"], "own": [] } }\n');
    expect(LaunchMarks.write('{ "launch": {} }\n', ['project'])).toBe(
      '{ "launch": { "done": ["project"] } }\n',
    );
  });

  test('done есть — заменён только массив; пустой список — пустой массив', () => {
    const text =
      '{\n  "launch": {\n    "done": [\n      "project",\n      "product"\n    ]\n  }\n}\n';
    expect(LaunchMarks.write(text, ['project'])).toBe(
      '{\n  "launch": {\n    "done": ["project"]\n  }\n}\n',
    );
    expect(parse(LaunchMarks.write(text, [])).launch).toEqual({ done: [] });
  });

  test('слово done в строке значения — не ключ: не тронуто', () => {
    const text =
      '{\n  "gen": { "packageScripts": { "x": "echo \\"done\\": [1]" } }\n}\n';
    const written = LaunchMarks.write(text, ['project']);
    expect(parse(written)).toEqual({
      gen: { packageScripts: { x: 'echo "done": [1]' } },
      launch: { done: ['project'] },
    });
  });

  test.each([
    [
      'строка со скобкой и литерал — члены корня, корень в одну строку',
      '{ "a": "}", "b": true }\n',
      '{ "a": "}", "b": true, "launch": { "done": ["project"] } }\n',
    ],
    [
      'экранирование в строке и число последним членом',
      '{\n  "a": "x\\"y\\\\",\n  "n": 12\n}\n',
      '{\n  "a": "x\\"y\\\\",\n  "n": 12,\n  "launch": { "done": ["project"] }\n}\n',
    ],
    [
      'строка значения в launch и «done» как значение вложенного объекта',
      '{ "launch": { "note": "[", "own": [{ "sheet": "done", "path": "a.md" }] } }\n',
      '{ "launch": { "done": ["project"], "note": "[", "own": [{ "sheet": "done", "path": "a.md" }] } }\n',
    ],
    [
      'CRLF — новый член с концом строки файла',
      '{\r\n  "a": 1\r\n}\r\n',
      '{\r\n  "a": 1,\r\n  "launch": { "done": ["project"] }\r\n}\r\n',
    ],
    [
      'CRLF, пустой корень',
      '{}\r\n',
      '{\r\n  "launch": { "done": ["project"] }\r\n}\r\n',
    ],
    [
      'табы и хвостовые пробелы последнего члена',
      '{\n\t"a": [1, 2]  \n}\n',
      '{\n\t"a": [1, 2],\n\t"launch": { "done": ["project"] }  \n}\n',
    ],
  ])(
    'форма настройки: %s — метка вписана, прочий текст байт-в-байт',
    (_, text, out) => {
      const written = LaunchMarks.write(text, ['project']);
      expect(written).toBe(out);
      expect(parse(written).launch).toMatchObject({ done: ['project'] });
    },
  );
});
