import { describe, expect, test } from 'bun:test';
import { LaunchExport, LaunchExportError } from './launch-export';
import { LAUNCH_TEMPLATES } from './launch-templates';

const SHEET = {
  name: 'voice',
  item: 'ui',
  path: 'docs/product/about/voice.md',
  content: '# Голос\n',
  step: 'Голос',
  part: 'product' as const,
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
  test('листы по форме возвращаются как есть; листы ядра проходят ту же сверку — кроме входа llms.txt: путь не .md у ядра свой', () => {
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
    const core = LAUNCH_TEMPLATES.sheets.filter(
      (sheet) => sheet.name !== 'entry',
    );
    expect(new LaunchExport({ sheets: core }).sheets()).toBe(core);
    expect(refusal({ sheets: LAUNCH_TEMPLATES.sheets })).toBe(
      'launch.sheets[0].path — путь документа .md',
    );
    expect(new LaunchExport({ sheets: [] }).sheets()).toEqual([]);
  });

  test.each([[5], [null], [[]], [{}], [{ sheets: {} }]])(
    'не объект с массивом sheets (%j) — отказ с требуемой формой',
    (launch) => {
      expect(refusal(launch)).toBe(
        'launch: нужен { sheets: [{ name, item, path, content, step, part?, required, risk, links?, mentions? }] }',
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
    [{ path: '../tone.md' }, 'path — путь внутри проекта, от его корня'],
    [{ path: 'docs/tone/' }, 'path — путь файла листа'],
    [{ path: 'docs/tone.txt' }, 'path — путь документа .md'],
    [{ path: 'TONE' }, 'path — путь документа .md'],
    [
      { path: 'node_modules/acme-ui/docs/tone.md' },
      'path — файл проекта, не в node_modules/',
    ],
    [{ path: 'docs\\tone.md' }, 'path — разделитель каталогов «/», без «\\»'],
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

  test.each([
    [
      { link: [] },
      'link — неизвестное поле; поля листа: name, item, path, content, step, part, required, risk, links, mentions',
    ],
    [
      { links: [{ in: 'voice', line: '-', inside: 'Знания' }] },
      'links[0].inside — неизвестное поле; поля места: in, under, line',
    ],
    [
      { mentions: [{ sheet: 'values', line: '-', name: 'values' }] },
      'mentions[0].name — неизвестное поле; поля упоминания: sheet, under, line',
    ],
  ])(
    'неизвестное поле %j — отказ с путём поля и списком известных',
    (patch, reason) => {
      expect(one(patch)).toBe(`launch.sheets[1].${reason}`);
    },
  );

  test('упоминание — сам лист или вторая строка о том же листе — отказ', () => {
    const line = '- [Ценности](./values.md)';
    expect(one({ mentions: [{ sheet: 'tone', line }] })).toBe(
      'launch.sheets[1].mentions[0].sheet — сам лист «tone»: строка — о другом листе',
    );
    expect(
      one({
        mentions: [
          { sheet: 'values', line },
          { sheet: 'voice', line },
          { sheet: 'values', under: 'Знания', line },
        ],
      }),
    ).toBe(
      'launch.sheets[1].mentions[2].sheet — вторая строка о листе «values»: о листе — одна строка',
    );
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

describe('LaunchExport: часть листа (part)', () => {
  test('свой шаг с частью и шаг ядра без части или с той же частью — приняты', () => {
    const sheets = [
      SHEET,
      { ...SHEET, name: 'channels', step: 'Каналы', part: 'project' as const },
      { ...SHEET, name: 'tone', step: 'Каркас', part: undefined },
      { ...SHEET, name: 'mood', step: 'Ценности', part: 'product' as const },
    ];
    expect(new LaunchExport({ sheets }).sheets()).toBe(sheets);
  });

  test.each([[{ part: undefined }]])(
    'свой шаг без части (%j) — отказ с именем листа и шагом',
    (patch) => {
      expect(one(patch)).toBe(
        'launch.sheets[1].part — лист «tone», шаг «Голос» не из ядра: нужна часть project или product',
      );
    },
  );

  test('свой шаг: поля part нет вовсе — тот же отказ', () => {
    const { part: _, ...bare } = SHEET;
    expect(refusal({ sheets: [bare] })).toBe(
      'launch.sheets[0].part — лист «voice», шаг «Голос» не из ядра: нужна часть project или product',
    );
  });

  test.each([['owner'], [1], [['product']], [null]])(
    'часть не из перечня (%j) — отказ',
    (part) => {
      expect(one({ part })).toBe('launch.sheets[1].part — project или product');
      expect(one({ part, step: 'Ценности' })).toBe(
        'launch.sheets[1].part — project или product',
      );
    },
  );

  test('часть противоречит части шага ядра — отказ с частью шага', () => {
    expect(one({ step: 'Ценности', part: 'project' })).toBe(
      'launch.sheets[1].part — лист «tone», шаг «Ценности» ядра — часть product',
    );
    expect(one({ step: 'Каркас', part: 'product' })).toBe(
      'launch.sheets[1].part — лист «tone», шаг «Каркас» ядра — часть project',
    );
  });
});
