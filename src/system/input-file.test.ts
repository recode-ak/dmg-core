import { describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { useTempDir } from '#core/testing/index';
import { InputFile } from './input-file';

const temp = useTempDir('dmg-core-input-');

async function read(text: string, file = 'server.json') {
  writeFileSync(temp().file(file), text);
  return new InputFile(temp().path).read(file);
}

async function refusal(text: string, file?: string): Promise<string> {
  const result = await read(text, file);
  return result?.ok === false ? result.errors.join('\n') : 'принят';
}

describe('InputFile', () => {
  test('годный файл — значение', async () => {
    expect(await read('{"a":[1,true,null,"б"]}')).toEqual({
      ok: true,
      value: { a: [1, true, null, 'б'] },
    });
  });

  test('BOM в начале не мешает', async () => {
    expect(await read('\uFEFF{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
  });

  test('нет файла — undefined', async () => {
    expect(await new InputFile(temp().path).read('нет.json')).toBeUndefined();
  });

  test.each([
    ['пустой файл', '', 'server.json пуст'],
    ['одни пробелы', ' \n\t\n', 'server.json пуст'],
    [
      'пропущена запятая',
      '{\n "a":1\n "b":2}',
      'server.json:3:2 — Expected "," but found ""b""',
    ],
    ['лишняя запятая', '{"a":1,}', 'server.json:1:7 — '],
    ['комментарий', '{"a":1 // x\n}', 'server.json:1:8 — '],
    ['комментарий после документа', '{"a":1}\n// x', 'server.json:2:1 — '],
    ['обрыв файла', '{"a":{"b":1', 'server.json:1:'],
    ['Infinity', '{"a":Infinity}', 'server.json:1:6 — '],
    ['undefined', '{"a":undefined}', 'server.json:1:6 — '],
    [
      'ключ дважды',
      '{\n "a":1,\n "a":2}',
      'server.json:3:2 — Duplicate key "a" in object literal',
    ],
    [
      'ключ дважды внутри',
      '{"a":{"b":[{"c":1,"c":2}]}}',
      'server.json:1:19 — Duplicate key "c" in object literal',
    ],
    [
      '__proto__ дважды',
      '{"__proto__":1,"__proto__":2}',
      'Duplicate key "__proto__"',
    ],
  ])('%s — отказ с местом', async (_, text, message) => {
    expect(await refusal(text)).toContain(message);
  });

  // Их принимает Bun.build, но не JSON.
  test.each([
    ['одинарные кавычки', "{'a':1}"],
    ['два документа', '{"a":1}{'],
    ['шестнадцатеричное число', '{"a":0x10}'],
  ])('%s — не JSON', async (_, text) => {
    expect(await refusal(text)).toStartWith('server.json — не JSON: ');
  });

  test('расширение не .json — повтор ключа всё равно отказ', async () => {
    expect(await refusal('{"a":1,"a":2}', 'server.txt')).toStartWith(
      'server.txt:1:8 — Duplicate key',
    );
  });
});
