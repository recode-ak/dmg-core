import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { LaunchPart, LaunchSheet } from '../../gen/launch-provider.types';
import { launch as exampleLaunch } from '../../testing/example-provider/dmg-core';
import { MarkdownDoc } from '../docs/markdown-doc';
import { LaunchCatalog, LaunchCatalogError } from './launch-catalog';
import type { LaunchCatalogOptions } from './launch-catalog.types';
import { LAUNCH_STEPS } from './launch-steps';
import { LAUNCH_TEMPLATES } from './launch-templates';

const ROOT = join(import.meta.dir, '../../..');
/** Листы процессов основы по части проверки */
const PROCESS: Record<LaunchPart, string> = {
  project: 'docs/product/processes/launch.md',
  product: 'docs/product/processes/describe.md',
};
const read = (path: string) => Bun.file(join(ROOT, path)).text();

const core = (options: Partial<LaunchCatalogOptions> = {}) =>
  new LaunchCatalog({
    name: '@acme/open-school',
    owned: [LAUNCH_TEMPLATES],
    ...options,
  });

/** Лист чужого владельца: поля сверх имени, пути и текста — как у теста */
const sheet = (
  name: string,
  path: string,
  content: string,
  links?: LaunchSheet['links'],
): LaunchSheet => ({
  name,
  item: 'ui',
  path,
  content,
  step: 'Слой',
  part: 'project',
  required: false,
  risk: 'без листа слой не описан',
  links,
});

const entry = (catalog: LaunchCatalog, name: string) => {
  const found = catalog.sheets().find((item) => item.name === name);
  if (found === undefined) throw new Error(`Нет листа: ${name}`);
  return found;
};

function refusal(create: () => unknown): string {
  try {
    create();
  } catch (error) {
    expect(error).toBeInstanceOf(LaunchCatalogError);
    return (error as Error).message;
  }
  throw new Error('ожидался отказ каталога');
}

describe('LaunchCatalog.code: код серий из имени проекта', () => {
  test.each([
    ['open-school', 'OS'],
    ['bakery', 'BA'],
    ['@acme/my-big-app', 'MBA'],
    ['x', 'XX'],
    ['app-2go', 'AG'],
    ['пекарня', 'XX'],
    ['123', 'XX'],
    ['', 'XX'],
    ['@acme/a', 'AX'],
  ])('%s → %s', (name, code) => {
    expect(LaunchCatalog.code(name)).toBe(code);
  });
});

describe('LaunchCatalog: листы ядра', () => {
  test('имена уникальны; у каждого пункт, путь, шаг и риск; в тексте и строке нет подстановок', () => {
    const sheets = core().sheets();
    const names = sheets.map((item) => item.name);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(sheets.map((item) => item.path)).size).toBe(names.length);
    for (const item of sheets) {
      for (const field of [item.item, item.path, item.step, item.risk]) {
        expect(field).not.toBe('');
      }
      expect(item.content).not.toContain('{{');
      for (const { line } of [...item.links, ...item.mentions]) {
        expect(line).not.toContain('{{');
      }
      expect(item.content).toEndWith('\n');
    }
  });

  test('пункты — в порядке каталога', () => {
    expect(core().items()).toEqual([
      'docs',
      'contour',
      'product',
      'values',
      'personas',
      'founder',
      'stack',
      'plans',
      'instructions',
    ]);
  });

  test('имя — без области, код серий — в шапках реестров', () => {
    const catalog = core();
    expect(entry(catalog, 'product').content).toStartWith(
      '# Продукт open-school\n',
    );
    for (const [title, series] of [
      ['Долг кода', 'C'],
      ['Долг тестов', 'T'],
      ['Пробелы продукта', 'D'],
    ]) {
      expect(entry(catalog, 'debt').content).toContain(
        `## ${title}\n\n**Серия:** \`${series}-DEBT-<n>\`\n\n**Последний выданный ID:** ${series}-DEBT-0\n`,
      );
      expect(entry(catalog, 'numbering').content).toContain(
        `| \`${series}-DEBT-<n>\` |`,
      );
    }
    expect(entry(catalog, 'debt').content).not.toContain('OS-DEBT');
    expect(entry(catalog, 'numbering').content).not.toContain('OS-DEBT');
    expect(entry(catalog, 'decisions').content).toContain('`D-OS-<n>`');
  });

  test('«Основа» дополнения ведёт на пакет из base по пути листа от docs/product/', () => {
    const asked: string[] = [];
    const catalog = core({
      base: (path) => {
        asked.push(path);
        return path === 'people/common.md' ? 'acme-ui' : 'dmg-core';
      },
    });
    expect(entry(catalog, 'common').content).toContain(
      '**Основа:** [общий блок](../../../node_modules/acme-ui/docs/product/people/common.md)',
    );
    expect(entry(catalog, 'contour').content).toContain(
      '**Основа:** [процесс dmg-core](../../node_modules/dmg-core/docs/product/index.md)',
    );
    expect(asked).toContain('index.md');
  });

  test('ссылки между листами — от каталога файла; у входа — от корня', () => {
    const catalog = core();
    expect(entry(catalog, 'personas').content).toContain(
      'Склад — [что движет человеком](./traits.md).',
    );
    expect(entry(catalog, 'docs-index').links).toEqual([
      {
        in: 'entry',
        file: 'llms.txt',
        item: 'docs',
        own: false,
        line: expect.stringContaining('- [Документация](docs/index.md): '),
      },
    ]);
  });

  test('место строки — лист каталога: файл, пункт и раздел его заготовки; строка считается от его файла', () => {
    expect(entry(core(), 'commands').links).toEqual([
      {
        in: 'manager',
        file: 'docs/product/manager.md',
        item: 'contour',
        own: false,
        under: 'Знания проекта',
        line: expect.stringContaining(
          '- [Команды и гейт](../guides/commands.md) — ',
        ),
      },
      {
        in: 'common',
        file: 'docs/product/people/common.md',
        item: 'contour',
        own: false,
        under: 'Знания проекта',
        line: expect.stringContaining(
          '- [Команды и гейт](../../guides/commands.md) — ',
        ),
      },
      {
        in: 'docs-index',
        file: 'docs/index.md',
        item: 'docs',
        own: false,
        under: 'Гайды',
        line: expect.stringContaining(
          '- [Команды и гейт](./guides/commands.md) — ',
        ),
      },
    ]);
  });
});

describe('LaunchCatalog: контракт для пакета слоя', () => {
  test('имена листов ядра и заголовки их заготовок, на которые ссылается слой, названы в гайде поставщика', async () => {
    const guide = await Bun.file(
      join(import.meta.dir, '../../../docs/guides/provider-extension.md'),
    ).text();
    const sheets = core().sheets();
    expect(sheets.map((item) => item.name)).toEqual([
      'entry',
      'docs-index',
      'contour',
      'people-index',
      'common',
      'product-specialist',
      'user-specialist',
      'manager',
      'product',
      'values',
      'personas',
      'traits',
      'founder',
      'tech-stack',
      'commands',
      'roadmap',
      'debt',
      'discussion',
      'deferred',
      'decisions',
      'numbering',
      'instructions',
    ]);
    const stable = guide
      .split('\n')
      .find((row) => row.startsWith('- **Имена ядра'));
    for (const { name } of sheets) expect(stable).toContain(`\`${name}\``);
    const having = (heading: string) =>
      sheets
        .filter(({ path, content }) =>
          new MarkdownDoc(path, content)
            .headings()
            .some(({ text }) => text === heading),
        )
        .map((item) => item.name);
    expect(having('Знания проекта')).toEqual([
      'common',
      'product-specialist',
      'user-specialist',
      'manager',
    ]);
    expect(having('Гайды')).toEqual(['docs-index']);
    for (const { name } of LAUNCH_STEPS) expect(stable).toContain(`«${name}»`);
    expect(core().items()).toContain('plans');
    expect(stable).toContain('пункт `plans`');
    expect(stable).toContain(
      '«Знания проекта» — у `common`, `product-specialist`, `user-specialist`, `manager`; «Гайды» — у `docs-index`',
    );
  });

  test('разделы обоих листов процесса, которые дополняет слой, есть в листах и названы в гайде поставщика', async () => {
    const guide = await Bun.file(
      join(ROOT, 'docs/guides/provider-extension.md'),
    ).text();
    const stable = guide
      .split('\n')
      .find((row) => row.startsWith('- **Имена ядра'));
    for (const path of Object.values(PROCESS)) {
      const sections = new MarkdownDoc(path, await read(path))
        .headings()
        .filter(({ level }) => level === 2)
        .map(({ text }) => text);
      for (const section of ['Шаги', 'Вопросы шагов']) {
        expect(sections).toContain(section);
      }
      expect(stable).toContain(`\`${path}\``);
    }
    for (const section of ['Шаги', 'Вопросы шагов']) {
      expect(stable).toContain(`«${section}»`);
    }
  });
});

describe('LaunchCatalog: тексты листов ядра', () => {
  test('файл инструкций — строка маршрута на лист входа первым абзацем, разделы «Язык», «Данные», «Запреты» с пометками, гейт', () => {
    expect(entry(core(), 'instructions')).toMatchObject({
      path: 'AGENTS.md',
      content: `# open-school

**Первое действие любой сессии — с задачей или с вопросом — прочитать целиком \`node_modules/dmg-core/docs/product/entry.md\`.** До этого не отвечай, не ищи по дереву и ничего не меняй: лист говорит, кто ты, что читать, в какой процесс идти и где лежит ответ на вопрос.

Проект на \`dmg-core\`. Файл — то, что агент знает в любой сессии: язык, данные, запреты, гейт; правь его как обычный текст проекта.

## Язык

> **Заполнить:** на каком языке ответы, документы и комментарии — шаг «Файл инструкций» запуска проекта

## Данные

> **Заполнить:** какие данные нельзя потерять и где они лежат; «живых данных пока нет» — тоже ответ — шаг «Файл инструкций» запуска проекта

## Запреты

> **Заполнить:** чего агенту нельзя делать без человека — шаг «Файл инструкций» запуска проекта

## Гейт

\`bun run check\` — гейт любой правки.
`,
    });
  });

  test('дополнение user называет место файлов персон словами, без пути: оглавление персон у продукта может лежать иначе', () => {
    const { content } = entry(core(), 'user-specialist');
    expect(content).toContain('- Файлы персон — рядом с оглавлением персон.\n');
    expect(content).not.toContain('docs/product/about/personas');
  });

  test('шаг листа и настройки — шаг таблицы процесса своей части; шаги процессов не повторяются; пометка называет шаг своего листа', async () => {
    const rows = async (part: LaunchPart) =>
      [
        ...(await read(PROCESS[part])).matchAll(
          /^\| \d+ \| ([^|]+) \| ([^|]+) \|/gm,
        ),
      ].map((row) => ({
        step: (row[1] ?? '').trim(),
        who: (row[2] ?? '').trim(),
      }));
    const projectRows = await rows('project');
    const productRows = await rows('product');
    const project = projectRows.map(({ step }) => step);
    const product = productRows.map(({ step }) => step);
    expect(project.length).toBeGreaterThan(5);
    expect(product.length).toBeGreaterThan(4);
    expect(project.filter((step) => product.includes(step))).toEqual([]);
    const table = { project, product };
    const sheets = core().sheets();
    for (const { step, part } of sheets) expect(table[part]).toContain(step);
    for (const { step } of LaunchCatalog.settings()) {
      expect(project).toContain(step);
    }
    // Шаги ядра — в листе своей части и в порядке LAUNCH_STEPS (порядок отчёта).
    for (const part of ['project', 'product'] as const) {
      const names = LAUNCH_STEPS.filter((step) => step.part === part).map(
        ({ name }) => name,
      );
      expect(table[part].filter((step) => names.includes(step))).toEqual(names);
    }
    // Шаги владельца (счёт визарда «шаг N из M») — у описания продукта, не у запуска.
    const owner = LAUNCH_STEPS.filter(({ part }) => part === 'product').map(
      ({ name }) => name,
    );
    expect(
      productRows
        .filter(({ who }) => who === 'product')
        .map(({ step }) => step),
    ).toEqual(owner);
    expect(projectRows.filter(({ who }) => who === 'product')).toEqual([]);
    const notes = sheets.flatMap((item) =>
      [...item.content.matchAll(/^> \*\*Заполнить:\*\* .*$/gm)].map((note) => ({
        step: item.step,
        note: note[0],
      })),
    );
    expect(notes.length).toBeGreaterThan(12);
    // Пометка называет шаг той же части, что лист, и процесс этой части.
    const partOf = (name?: string) =>
      LAUNCH_STEPS.find((step) => step.name === name)?.part;
    for (const { step, note } of notes) {
      const [, named, process] =
        / — шаг «([^»]+)» (запуска проекта|описания продукта)$/.exec(note) ??
        [];
      expect(partOf(named)).toBe(partOf(step));
      expect(process).toBe(
        partOf(step) === 'product' ? 'описания продукта' : 'запуска проекта',
      );
    }
  });
});

describe('LaunchCatalog: свои листы продукта (launch.own)', () => {
  const own = [
    { sheet: 'values', path: 'docs/product/about/product.md' },
    { sheet: 'common', path: 'docs/team/common.md' },
    { sheet: 'gone', path: 'docs/gone.md' },
  ];

  test('свой лист лежит по объявленному пути; ссылка заготовки ведёт на него', () => {
    const catalog = core({ own });
    expect(entry(catalog, 'values')).toMatchObject({
      own: true,
      path: 'docs/product/about/product.md',
    });
    expect(entry(catalog, 'product')).toMatchObject({ own: false });
    expect(entry(catalog, 'values').links[1]).toMatchObject({
      in: 'product-specialist',
      file: 'docs/product/people/product.md',
      line: expect.stringContaining('- [Ценности](../about/product.md) — '),
    });
  });

  test('место — свой путь листа-оглавления, строка считается от него', () => {
    expect(entry(core({ own }), 'tech-stack').links[0]).toMatchObject({
      in: 'common',
      file: 'docs/team/common.md',
      own: true,
      line: expect.stringContaining('(../product/about/tech-stack.md)'),
    });
  });

  test('имя, которого нет в каталоге, — не отказ: названо отдельно', () => {
    expect(core({ own }).unknownOwn()).toEqual(['gone']);
  });
});

describe('LaunchCatalog: листы поставщиков и отказы', () => {
  test('листы владельцев идут в порядке списка; подстановки действуют и у поставщика', () => {
    const catalog = core({
      owned: [
        LAUNCH_TEMPLATES,
        {
          owner: 'acme-ui',
          sheets: [
            sheet('tone', 'docs/product/about/tone.md', '# Тон\n'),
            sheet(
              'voice',
              'docs/product/about/voice.md',
              '# Голос {{name}}\n\nСверяй с [тоном]({{sheet:tone}}).\n',
            ),
          ],
        },
      ],
    });
    expect(catalog.sheets().at(-1)).toMatchObject({
      name: 'voice',
      content: '# Голос open-school\n\nСверяй с [тоном](./tone.md).\n',
    });
    expect(catalog.items().at(-1)).toBe('ui');
  });

  test('образец поставщика (фикстура example-provider): место в листе ядра, строка о листе ценностей — по его месту у продукта', () => {
    const catalog = core({
      owned: [
        LAUNCH_TEMPLATES,
        { owner: 'example-provider', sheets: exampleLaunch.sheets },
      ],
      own: [{ sheet: 'values', path: 'docs/product/about/product.md' }],
    });
    expect(entry(catalog, 'example-units')).toMatchObject({
      links: [{ file: 'docs/product/people/common.md' }],
      mentions: [
        {
          sheet: 'values',
          line: '- [Ценности](./product.md) — сверяешь с ними состав единиц',
        },
      ],
    });
    expect(entry(catalog, 'example-unit-rules').links[0]).toMatchObject({
      file: 'docs/product/about/example-units.md',
      under: 'Листы слоя',
    });
  });

  test('имя листа повторилось — отказ с обоими владельцами', () => {
    const create = () =>
      core({
        owned: [
          LAUNCH_TEMPLATES,
          { owner: 'acme-ui', sheets: [sheet('values', 'docs/v.md', '# V\n')] },
        ],
      });
    expect(refusal(create)).toBe(
      'лист «values» объявлен дважды: dmg-core и acme-ui',
    );
  });

  test('два поставщика: листы и пункты — в порядке списка владельцев; имя повторилось между ними — отказ с обоими', () => {
    const two = (name: string) =>
      core({
        owned: [
          LAUNCH_TEMPLATES,
          {
            owner: 'acme-chat',
            sheets: [{ ...sheet('bot', 'docs/b.md', '# Б\n'), item: 'chat' }],
          },
          { owner: 'acme-ui', sheets: [sheet(name, 'docs/v.md', '# V\n')] },
        ],
      });
    const catalog = two('voice');
    expect(
      catalog
        .sheets()
        .slice(-2)
        .map((item) => item.name),
    ).toEqual(['bot', 'voice']);
    expect(catalog.items().slice(-2)).toEqual(['chat', 'ui']);
    expect(refusal(() => two('bot'))).toBe(
      'лист «bot» объявлен дважды: acme-chat и acme-ui',
    );
  });

  test('текст заготовки ссылается на лист другого пункта — отказ: такой лист мог не появиться', () => {
    const create = () =>
      core({
        owned: [
          LAUNCH_TEMPLATES,
          {
            owner: 'acme-ui',
            sheets: [sheet('voice', 'docs/v.md', '[ц]({{sheet:values}})\n')],
          },
        ],
      });
    expect(refusal(create)).toBe(
      'лист «voice» (acme-ui): подстановка {{sheet:values}} в тексте заготовки — лист другого пункта: его называет строка mentions заготовки либо links самого листа',
    );
  });

  test('mentions: строка о листе чужого пункта считается от файла листа; неизвестное имя — отказ', () => {
    const voice = (name: string) => ({
      ...sheet('voice', 'docs/product/people/voice.md', '# Голос\n'),
      mentions: [{ sheet: name, line: `- [Ц]({{sheet:${name}}}) — сверяешь` }],
    });
    const create = (name: string) => () =>
      core({
        owned: [LAUNCH_TEMPLATES, { owner: 'acme-ui', sheets: [voice(name)] }],
        own: [{ sheet: 'values', path: 'docs/credo.md' }],
      });
    expect(create('values')().sheets().at(-1)?.mentions).toEqual([
      { sheet: 'values', line: '- [Ц](../../credo.md) — сверяешь' },
    ]);
    expect(refusal(create('nope'))).toBe(
      'лист «voice» (acme-ui): mentions называет лист «nope» — такого листа нет',
    );
  });

  test('путь совпал у двух листов — отказ с обоими именами и владельцами', () => {
    const create = () =>
      core({
        owned: [
          LAUNCH_TEMPLATES,
          {
            owner: 'acme-ui',
            sheets: [sheet('credo', 'docs/product/about/values.md', '# Ц\n')],
          },
        ],
      });
    expect(refusal(create)).toBe(
      'путь docs/product/about/values.md у двух листов: «values» (dmg-core) и «credo» (acme-ui)',
    );
  });

  test('место строки: неизвестный лист или раздел, которого нет в его заготовке, — отказ', () => {
    const voice = (links: LaunchSheet['links']) => () =>
      core({
        owned: [
          LAUNCH_TEMPLATES,
          {
            owner: 'acme-ui',
            sheets: [sheet('voice', 'docs/v.md', '# Голос\n', links)],
          },
        ],
      });
    const line = '- [Голос]({{sheet:voice}}) — пишешь';
    expect(refusal(voice([{ in: 'docs/index.md', line }]))).toBe(
      'лист «voice» (acme-ui): links называет лист «docs/index.md» — такого листа нет',
    );
    expect(
      refusal(voice([{ in: 'common', under: 'Знания проэкта', line }])),
    ).toBe(
      'лист «voice» (acme-ui): links: в заготовке листа «common» нет раздела «Знания проэкта»',
    );
    expect(
      voice([{ in: 'common', under: 'Знания проекта', line }])()
        .sheets()
        .at(-1)?.links[0]?.line,
    ).toBe('- [Голос](../../v.md) — пишешь');
  });

  test('раздел under проходит те же подстановки, что текст заготовки, и сверяется с её заголовками после них', () => {
    const pair = (under: string) => () =>
      core({
        owned: [
          LAUNCH_TEMPLATES,
          {
            owner: 'acme-ui',
            sheets: [
              sheet('tone', 'docs/t.md', '# Тон\n\n## Знания {{name}}\n'),
              {
                ...sheet('voice', 'docs/v.md', '# Голос\n\n## О {{name}}\n', [
                  { in: 'tone', under, line: '- [Голос]({{sheet:voice}})' },
                ]),
                mentions: [
                  {
                    sheet: 'values',
                    under: 'О {{name}}',
                    line: '- [Ценности]({{sheet:values}})',
                  },
                ],
              },
            ],
          },
        ],
      });
    for (const under of ['Знания {{name}}', 'Знания open-school']) {
      const voice = pair(under)().sheets().at(-1);
      expect(voice?.links[0]).toMatchObject({ under: 'Знания open-school' });
      expect(voice?.mentions[0]).toMatchObject({ under: 'О open-school' });
    }
    expect(refusal(pair('Знания {{code}}'))).toBe(
      'лист «voice» (acme-ui): links: в заготовке листа «tone» нет раздела «Знания OS»',
    );
    expect(refusal(pair('Знания {{nope}}'))).toBe(
      'лист «voice» (acme-ui): неизвестная подстановка {{nope}}',
    );
  });

  test('{{sheet:…}} в строке: в links — только сам лист, в mentions — только названный', () => {
    const voice = (extra: Partial<LaunchSheet>) => () =>
      core({
        owned: [
          LAUNCH_TEMPLATES,
          {
            owner: 'acme-ui',
            sheets: [
              {
                ...sheet('voice', 'docs/v.md', '# Голос\n\n## Знания\n'),
                ...extra,
              },
            ],
          },
        ],
      });
    expect(
      refusal(
        voice({ links: [{ in: 'entry', line: '- [Ц]({{sheet:values}})' }] }),
      ),
    ).toBe(
      'лист «voice» (acme-ui): подстановка {{sheet:values}} в строке links — только сам лист «voice»',
    );
    expect(
      refusal(
        voice({
          mentions: [{ sheet: 'values', line: '- [П]({{sheet:product}})' }],
        }),
      ),
    ).toBe(
      'лист «voice» (acme-ui): подстановка {{sheet:product}} в строке mentions — только лист «values»',
    );
    expect(
      refusal(
        voice({
          mentions: [
            {
              sheet: 'values',
              under: 'Знание',
              line: '- [Ц]({{sheet:values}})',
            },
          ],
        }),
      ),
    ).toBe(
      'лист «voice» (acme-ui): mentions: в заготовке листа «voice» нет раздела «Знание»',
    );
  });

  test('подстановка — только {{слово}} и {{слово:имя}} без пробелов; прочее с {{ — текст', () => {
    const text =
      '# Голос {{name}}\n\n```\n{{ user.name }} {{#each items}} {{Name}} {{a.b}} {{}}\n```\n';
    const catalog = new LaunchCatalog({
      name: 'acme',
      owned: [{ owner: 'acme-ui', sheets: [sheet('voice', 'v.md', text)] }],
    });
    expect(catalog.sheets()[0]?.content).toBe(
      '# Голос acme\n\n```\n{{ user.name }} {{#each items}} {{Name}} {{a.b}} {{}}\n```\n',
    );
  });

  test('{{слово}} без пробелов — подстановка и в блоке кода; пример кода пишется с пробелами', () => {
    const text = '# Голос\n\n```\n{{name}} {{ name }}\n```\n';
    const catalog = new LaunchCatalog({
      name: 'acme',
      owned: [{ owner: 'acme-ui', sheets: [sheet('voice', 'v.md', text)] }],
    });
    expect(catalog.sheets()[0]?.content).toBe(
      '# Голос\n\n```\nacme {{ name }}\n```\n',
    );
  });

  test('неизвестный лист или подстановка в тексте — отказ с именем листа', () => {
    const one = (content: string) => () =>
      new LaunchCatalog({
        name: 'acme',
        owned: [
          { owner: 'acme-ui', sheets: [sheet('voice', 'v.md', content)] },
        ],
      });
    expect(refusal(one('[x]({{sheet:nope}})\n'))).toBe(
      'лист «voice» (acme-ui): подстановка {{sheet:nope}} — такого листа нет',
    );
    expect(refusal(one('{{title}}\n'))).toBe(
      'лист «voice» (acme-ui): неизвестная подстановка {{title}}',
    );
    expect(refusal(one('{{name:x}}\n'))).toBe(
      'лист «voice» (acme-ui): неизвестная подстановка {{name:x}}',
    );
    expect(refusal(one('{{base}}\n'))).toBe(
      'лист «voice» (acme-ui): подстановка {{base}} — только у листа под docs/product/',
    );
  });
});

describe('LaunchCatalog: часть проверки у листа', () => {
  test('лист ядра — часть своего шага: проект — каркас, стек, планы, инструкции; продукт — вход и листы продукта; «Отложенное» — пустой реестр планов, проект', () => {
    const parts = Object.fromEntries(
      core()
        .sheets()
        .map(({ name, part }) => [name, part]),
    );
    expect(
      Object.keys(parts).filter((name) => parts[name] === 'product'),
    ).toEqual(['entry', 'product', 'values', 'personas', 'traits', 'founder']);
    expect(parts['tech-stack']).toBe('project');
    expect(parts.numbering).toBe('project');
    expect(parts.instructions).toBe('project');
    expect(entry(core(), 'deferred')).toMatchObject({
      item: 'plans',
      step: 'Очереди и планы',
      part: 'project',
    });
  });

  test('лист поставщика: свой шаг — часть из поля; шаг ядра без поля — часть шага', () => {
    const catalog = core({
      owned: [
        LAUNCH_TEMPLATES,
        {
          owner: 'dmg-ui',
          sheets: [
            {
              ...sheet('voice', 'docs/voice.md', '# Голос\n'),
              step: 'Голос',
              part: 'product',
            },
            {
              ...sheet('tone', 'docs/tone.md', '# Тон\n'),
              step: 'Ценности',
              part: undefined,
            },
          ],
        },
      ],
    });
    expect(entry(catalog, 'voice').part).toBe('product');
    expect(entry(catalog, 'tone').part).toBe('product');
  });

  test('свой шаг без части — отказ каталога с именем листа и владельца', () => {
    expect(
      refusal(() =>
        core({
          owned: [
            LAUNCH_TEMPLATES,
            {
              owner: 'dmg-ui',
              sheets: [
                {
                  ...sheet('voice', 'docs/voice.md', '# Голос\n'),
                  part: undefined,
                },
              ],
            },
          ],
        }),
      ),
    ).toBe(
      'лист «voice» (dmg-ui): шаг «Слой» не из ядра — нужна часть project или product',
    );
  });

  test('один свой шаг с разными частями у разных листов — отказ каталога', () => {
    const owned = (
      owner: string,
      name: string,
      part: 'project' | 'product',
    ) => ({
      owner,
      sheets: [{ ...sheet(name, `docs/${name}.md`, `# ${name}\n`), part }],
    });
    expect(
      refusal(() =>
        core({
          owned: [
            LAUNCH_TEMPLATES,
            owned('dmg-ui', 'channels', 'project'),
            owned('dmg-maps', 'routes', 'product'),
          ],
        }),
      ),
    ).toBe(
      'шаг «Слой»: часть project у «channels» (dmg-ui) и product у «routes» (dmg-maps)',
    );
  });
});

/** Лист формы части product: файл, текст и разделы формы */
type FormSheet = {
  readonly path: string;
  readonly text: string;
  readonly sections: readonly string[];
};

/** Формы листов части product: разделы, где каждый пункт-поле несёт источник */
const FORMS = [
  {
    path: 'docs/product/product-description.md',
    sections: ['Лист продукта', 'Лист ценностей'],
  },
  {
    path: 'docs/product/personas.md',
    sections: [
      'Файл персоны',
      'Оглавление персон',
      'Склад',
      'Персона специалиста',
    ],
  },
] as const;
const ROADMAP = 'docs/product/processes/roadmap.md';
/** Виды источника без вопроса — закрытым перечнем «раздел / поле» */
const WITHOUT_QUESTION: Readonly<Record<string, readonly string[]>> = {
  'по мере роста': [
    'Лист продукта / Роли',
    'Лист продукта / Модули',
    'Оглавление персон / Оси',
  ],
  'из листа стека': ['Лист продукта / Вводный абзац'],
  'пишет агент': [
    'Лист ценностей / Назначение',
    'Оглавление персон / Источник и дата',
  ],
};
/** Поле формы: `- **«Имя»**` или `` - `**Имя:**` `` */
const FIELD_RE = /^- (?:\*\*«([^»]+)»\*\*|`\*\*([^`]+?):\*\*`)/;
/** Жирный пункт без разметки поля: правило в форме несёт двоеточие внутри жирного */
const BARE_RE = /^- \*\*([^*«`]*[^*«`:])\*\*/;
const SOURCE_RE = /\*Источник:\*\s*(.+?)\.?\s*$/;
const STEP_RE = /^шаг «([^»]+)» — «([^»]+)»$/;

/** Строки раздела заголовка уровня level (вне кода) до следующего заголовка не глубже */
function section(
  doc: MarkdownDoc,
  level: number,
  name: string,
  from = 0,
): string[] | undefined {
  const lines = doc.lines().filter(({ code }) => !code);
  const headings = doc.headings();
  const start = headings.find(
    (h) => h.level === level && h.text === name && h.line > from,
  );
  if (start === undefined) return undefined;
  const end = headings.find((h) => h.line > start.line && h.level <= level);
  return lines
    .filter(
      ({ line }) => line > start.line && (end === undefined || line < end.line),
    )
    .map(({ text }) => text);
}

/** Подразделы `###` раздела «Вопросы шагов» листа описания: шаг → его вопросы (пункты без «Зачем») */
function stepQuestions(describe: MarkdownDoc): Map<string, string> {
  const steps = new Map<string, string>();
  const questions = describe
    .headings()
    .find((h) => h.level === 2 && h.text === 'Вопросы шагов');
  if (questions === undefined) return steps;
  const end = describe
    .headings()
    .find((h) => h.line > questions.line && h.level <= 2);
  for (const h of describe.headings()) {
    const inside =
      h.level === 3 &&
      h.line > questions.line &&
      (end === undefined || h.line < end.line);
    if (inside)
      steps.set(
        h.text,
        (section(describe, 3, h.text, h.line - 1) ?? [])
          .filter((text) => text.startsWith('- '))
          .map((text) => text.split('*Зачем:')[0] ?? '')
          .join('\n'),
      );
  }
  return steps;
}

/**
 * Нарушения формы листов части product: поле формы без источника или с источником, который
 * вопроса не называет. Шаг — заголовок «Вопросов шагов» `describe.md` и
 * цитата его вопроса; вопрос дорожной карты — имя поля в «Вопросах
 * владельцу» её листа; виды без вопроса — только у полей перечня.
 */
function formViolations(
  forms: readonly FormSheet[],
  describe: string,
  roadmap: string | undefined,
  allowed: Readonly<Record<string, readonly string[]>> = WITHOUT_QUESTION,
): string[] {
  const steps = stepQuestions(new MarkdownDoc('describe.md', describe));
  const owner =
    roadmap === undefined
      ? undefined
      : (
          section(new MarkdownDoc(ROADMAP, roadmap), 2, 'Вопросы владельцу') ??
          []
        ).join('\n');
  const found: string[] = [];
  for (const form of forms) {
    const doc = new MarkdownDoc(form.path, form.text);
    for (const name of form.sections) {
      const lines = section(doc, 2, name);
      if (lines === undefined) {
        found.push(`${form.path} «${name}»: раздела нет`);
        continue;
      }
      for (const text of lines) {
        const bare = BARE_RE.exec(text)?.[1];
        if (bare !== undefined)
          found.push(
            `${form.path} «${name}»: жирный пункт «${bare}» без разметки поля`,
          );
      }
      const fields = lines.flatMap((text) => {
        const match = FIELD_RE.exec(text);
        return match ? [{ field: match[1] ?? match[2] ?? '', text }] : [];
      });
      if (fields.length === 0)
        found.push(`${form.path} «${name}»: раздел без полей`);
      for (const { field, text } of fields) {
        const at = `${form.path} «${name}» / ${field}: `;
        const source = SOURCE_RE.exec(text)?.[1];
        if (source === undefined) {
          found.push(`${at}нет источника`);
          continue;
        }
        for (const kind of source.split('; ')) {
          const step = STEP_RE.exec(kind);
          if (step) {
            const [, title = '', quote = ''] = step;
            const questions = steps.get(title);
            if (questions === undefined)
              found.push(
                `${at}шага «${title}» нет в «Вопросах шагов» describe.md`,
              );
            else if (!questions.includes(quote))
              found.push(`${at}цитаты «${quote}» нет в шаге «${title}»`);
          } else if (kind === 'вопрос дорожной карты') {
            if (owner === undefined)
              found.push(
                `${at}вопрос дорожной карты: листа processes/roadmap.md нет`,
              );
            else if (!owner.includes(`«${field}»`))
              found.push(
                `${at}вопрос дорожной карты: поле не названо в «Вопросах владельцу» roadmap.md`,
              );
          } else if (kind in allowed) {
            if (!allowed[kind]?.includes(`${name} / ${field}`))
              found.push(`${at}«${kind}» — поле не в перечне`);
          } else found.push(`${at}неизвестный источник «${kind}»`);
        }
      }
    }
  }
  return found;
}

describe('Формы листов части product: у поля — источник, источник называет вопрос', () => {
  const DESCRIBE = [
    '## Шаги',
    '',
    '### Ценности',
    '',
    '- Что важно?',
    '',
    '## Вопросы шагов',
    '',
    '### Персоны',
    '',
    '- Кто люди продукта? Что ему мешает? *Зачем: ради кого каждое дело.*',
    '',
    'Источник и дата персон — в оглавлении.',
    '',
    '## Итог',
    '',
    '- Чего боится — не вопрос шага.',
  ].join('\n');
  const OWNER =
    '## Вопросы владельцу\n\n- ответ о закрытом — в «Чувствительное»\n';
  const ALLOWED = { 'пишет агент': ['Форма / Назначение'] };
  const form = (...lines: string[]): FormSheet => ({
    path: 'f.md',
    text: ['# Ф', '', '## Форма', '', ...lines, '', '## Дальше', ''].join('\n'),
    sections: ['Форма'],
  });
  const check = (sheet: FormSheet) =>
    formViolations([sheet], DESCRIBE, OWNER, ALLOWED);

  test.each([
    [
      'поле без источника',
      form('- `**Кто:**` — кто он'),
      'f.md «Форма» / Кто: нет источника',
    ],
    [
      'неизвестный вид',
      form('- `**Кто:**` — кто он. *Источник:* спросим потом.'),
      'f.md «Форма» / Кто: неизвестный источник «спросим потом»',
    ],
    [
      'шаг вне «Вопросов шагов»',
      form('- `**Кто:**` — кто он. *Источник:* шаг «Ценности» — «Что важно».'),
      'f.md «Форма» / Кто: шага «Ценности» нет в «Вопросах шагов» describe.md',
    ],
    [
      'цитаты нет в подразделе шага',
      form(
        '- `**Боится:**` — страх. *Источник:* шаг «Персоны» — «Чего боится».',
      ),
      'f.md «Форма» / Боится: цитаты «Чего боится» нет в шаге «Персоны»',
    ],
    [
      'цитата из «Зачем», а не из вопроса',
      form(
        '- `**Цель:**` — цель. *Источник:* шаг «Персоны» — «ради кого каждое дело».',
      ),
      'f.md «Форма» / Цель: цитаты «ради кого каждое дело» нет в шаге «Персоны»',
    ],
    [
      'цитата из прозы под шагом',
      form(
        '- `**Кто:**` — кто. *Источник:* шаг «Персоны» — «Источник и дата персон».',
      ),
      'f.md «Форма» / Кто: цитаты «Источник и дата персон» нет в шаге «Персоны»',
    ],
    [
      'жирный пункт без разметки поля',
      form(
        '- **«Назначение»** — о листе. *Источник:* пишет агент.',
        '- **Цены** — сколько стоит.',
      ),
      'f.md «Форма»: жирный пункт «Цены» без разметки поля',
    ],
    [
      'поле не названо в «Вопросах владельцу»',
      form('- **«Термины»** — слова дела. *Источник:* вопрос дорожной карты.'),
      'f.md «Форма» / Термины: вопрос дорожной карты: поле не названо в «Вопросах владельцу» roadmap.md',
    ],
    [
      'вид без вопроса у поля вне перечня',
      form('- **«Ценности»** — что важно. *Источник:* пишет агент.'),
      'f.md «Форма» / Ценности: «пишет агент» — поле не в перечне',
    ],
    [
      'раздел формы без строк полей',
      form('Поля — прозой: кто он и чего хочет.'),
      'f.md «Форма»: раздел без полей',
    ],
  ])('%s → нарушение', (_, sheet, violation) => {
    expect(check(sheet)).toEqual([violation]);
  });

  test('листа дорожной карты нет — отказ строкой, а не исключение чтения', () => {
    const sheet = form(
      '- **«Чувствительное»** — что закрыто. *Источник:* вопрос дорожной карты.',
    );
    expect(formViolations([sheet], DESCRIBE, undefined, ALLOWED)).toEqual([
      'f.md «Форма» / Чувствительное: вопрос дорожной карты: листа processes/roadmap.md нет',
    ]);
  });

  test('раздела формы нет — нарушение с именем раздела', () => {
    expect(check({ ...form(), sections: ['Форма', 'Склад'] })).toEqual([
      'f.md «Форма»: раздел без полей',
      'f.md «Склад»: раздела нет',
    ]);
  });

  test('верная разметка: цитата в шаге, имя в «Вопросах владельцу», перечень, два вида; жирное правило — не поле', () => {
    const sheet = form(
      '- `**Кто:**` — кто он. *Источник:* шаг «Персоны» — «Кто люди продукта».',
      '- **«Чувствительное»** — что закрыто. *Источник:* вопрос дорожной карты.',
      '- **«Назначение»** — о листе. *Источник:* пишет агент.',
      '- `**Мешает:**` — боль. *Источник:* шаг «Персоны» — «Что ему мешает»; пишет агент',
      '- **вопрос команде:** что помогает — правило, не поле',
    );
    expect(check(sheet)).toEqual([
      'f.md «Форма» / Мешает: «пишет агент» — поле не в перечне',
    ]);
  });

  test('формы основы: у каждого поля источник, и он называет вопрос', async () => {
    const forms = await Promise.all(
      FORMS.map(async ({ path, sections }) => ({
        path,
        sections,
        text: await read(path),
      })),
    );
    const roadmap = Bun.file(join(ROOT, ROADMAP));
    expect(
      formViolations(
        forms,
        await read(PROCESS.product),
        (await roadmap.exists()) ? await roadmap.text() : undefined,
      ),
    ).toEqual([]);
  });
});
