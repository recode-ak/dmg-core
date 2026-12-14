import { describe, expect, test } from 'bun:test';
import { LaunchExport, LaunchExportError } from './launch-export';
import { LAUNCH_TEMPLATES } from './launch-templates';

const SHEET = {
  name: 'voice',
  item: 'ui',
  path: 'docs/product/about/voice.md',
  content: '# Голос\n',
  step: 'Голос',
  required: false,
  risk: 'тексты продукта звучат вразнобой',
};

function refusal(launch: unknown): string {
  try {
    new LaunchExport(launch).sheets();
  } catch (error) {
    expect(error).toBeInstanceOf(LaunchExportError);
    return (error as Error).message;
  }
  throw new Error('ожидался отказ формы');
}

const one = (patch: Record<string, unknown>) =>
  refusal({ sheets: [SHEET, { ...SHEET, name: 'tone', ...patch }] });

describe('LaunchExport: форма экспорта launch', () => {
  test('листы по форме возвращаются как есть; листы ядра проходят ту же сверку', () => {
    const sheets = [
      SHEET,
      {
        ...SHEET,
        name: 'tone',
        path: 'docs/tone.md',
        links: [{ in: 'voice', under: 'Знания', line: '- [Тон](./tone.md)' }],
        mentions: [{ sheet: 'values', line: '- [Ценности](./values.md)' }],
      },
    ];
    expect(new LaunchExport({ sheets }).sheets()).toBe(sheets);
    expect(new LaunchExport({ sheets: LAUNCH_TEMPLATES.sheets }).sheets()).toBe(
      LAUNCH_TEMPLATES.sheets,
    );
    expect(new LaunchExport({ sheets: [] }).sheets()).toEqual([]);
  });

  test.each([[5], [null], [[]], [{}], [{ sheets: {} }]])(
    'не объект с массивом sheets (%j) — отказ с требуемой формой',
    (launch) => {
      expect(refusal(launch)).toBe(
        'launch: нужен { sheets: [{ name, item, path, content, step, required, risk, links?, mentions? }] }',
      );
    },
  );

  test('лист — не объект — отказ с путём', () => {
    expect(refusal({ sheets: [SHEET, 'tone'] })).toBe(
      'launch.sheets[1] — объект листа',
    );
  });

  test.each([
    [{ name: 'Tone_Of' }, 'name — имя листа в kebab-case (a-z, 0-9, дефисы)'],
    [{ name: 7 }, 'name — имя листа в kebab-case (a-z, 0-9, дефисы)'],
    [{ item: 'UI' }, 'item — имя пункта в kebab-case (a-z, 0-9, дефисы)'],
    [{ step: undefined }, 'step — непустая строка'],
    [{ risk: '' }, 'risk — непустая строка'],
    [{ required: 'да' }, 'required — true или false'],
    [{ path: '/etc/tone.md' }, 'path — путь внутри проекта, от его корня'],
    [
      { path: './docs/tone.md' },
      'path — путь в нормальной форме: docs/tone.md',
    ],
    [{ path: 'docs/tone/' }, 'path — путь файла листа'],
    [{ path: 3 }, 'path — путь файла листа'],
    [{ content: '# Тон' }, 'content — текст, кончается переводом строки'],
    [{ content: 1 }, 'content — текст, кончается переводом строки'],
  ])('поле листа %j — отказ с путём поля', (patch, reason) => {
    expect(one(patch)).toBe(`launch.sheets[1].${reason}`);
  });

  test.each([
    [{ links: {} }, 'links — массив мест { in, under?, line }'],
    [{ links: [null] }, 'links[0] — место { in, under?, line }'],
    [{ links: [{ in: 5, line: '-' }] }, 'links[0].in — имя листа каталога'],
    [{ links: [{ in: 'voice' }] }, 'links[0].line — непустая строка'],
    [
      { links: [{ in: 'voice', under: 1, line: '-' }] },
      'links[0].under — заголовок раздела строкой',
    ],
    [{ mentions: 'values' }, 'mentions — массив строк { sheet, under?, line }'],
    [
      { mentions: [{ sheet: 'values', line: '-' }, { line: '-' }] },
      'mentions[1].sheet — имя листа каталога',
    ],
    [
      { mentions: [{ sheet: 'values', line: '' }] },
      'mentions[0].line — непустая строка',
    ],
  ])('места и строки %j — отказ с путём поля', (patch, reason) => {
    expect(one(patch)).toBe(`launch.sheets[1].${reason}`);
  });

  test('место — сам лист или второе место в том же листе — отказ', () => {
    const line = '- [Тон](./tone.md)';
    expect(one({ links: [{ in: 'tone', line }] })).toBe(
      'launch.sheets[1].links[0].in — сам лист «tone»: место строки — файл другого листа',
    );
    expect(
      one({
        links: [
          { in: 'voice', line },
          { in: 'common', under: 'Знания проекта', line },
          { in: 'voice', under: 'Знания', line },
        ],
      }),
    ).toBe(
      'launch.sheets[1].links[2].in — второе место в файле листа «voice»: у листа одна строка в файле',
    );
  });
});
