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
});
