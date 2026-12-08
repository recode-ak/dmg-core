import { describe, expect, test } from 'bun:test';
import { LegacyAppDef } from '../domain/domain-provider.fixture';
import type { GraphNode } from '../graph.types';
import { CodePaths } from './code-paths';
import { shopApp } from './docs.fixture';
import {
  at,
  cellsOf,
  codeLine,
  defaultLayout,
  type Files,
  lineWith,
  page,
  rowWith,
  TODO_CODE,
} from './docs.test-kit';
import type { GraphDocsCode, GraphDocsKind } from './graph-docs.types';
import { StateDocs } from './state-docs';

const STORE = { store: { dir: 'src/shop/{m}' } } as const;
const TASK_DESCRIPTION = 'Добавляет открытую задачу в список вызывающего.';
const CREATE_TASK = 'example/todo/createTask.md';

/** Все узлы учебного домена, у которых домен объявляет `code`, по кодовым единицам. */
const DOMAIN_IDS = [
  'example/todo',
  'example/todo/archiveDoneTasks',
  'example/todo/assignTask',
  'example/todo/completeTask',
  'example/todo/completeTasks',
  'example/todo/createTask',
  'example/todo/getTask',
  'example/todo/getTaskAssignee',
  'example/todo/listAssignedTasks',
  'example/todo/listTasks',
  'example/todo/releaseRemovedUserTasks',
  'example/todo/task',
  'example/users',
  'example/users/getUser',
  'example/users/removeUser',
  'example/users/user',
];

const NO_UC_DOMAIN =
  'нет `*.uc.ts` для «createTask» под src/platform/domain/todo';
const NO_UC_BACKEND = 'нет `*.uc.ts` для «createTask» под src/backend/todo';

const last = (node: GraphNode): string => node.id.split('/').at(-1) ?? '';

/** Страница вида `item`: путь `<слой store>/<модуль>/items/<имя>.item.ts`. */
const itemCode = (node: GraphNode, lookup: GraphDocsCode): readonly string[] =>
  lookup.find({
    place: { layer: 'store' },
    module: node.id.split('/')[1] ?? '',
    name: last(node),
    suffix: 'item',
    within: 'items',
  });

/** Строка `tag`: `<слой store>/<модуль>/<имя>.tag.ts`. */
const tagCode = (node: GraphNode, lookup: GraphDocsCode): readonly string[] =>
  lookup.find({
    place: { layer: 'store' },
    module: node.id.split('/')[1] ?? '',
    name: last(node),
    suffix: 'tag',
  });

const stateOf = (
  files: readonly string[],
  options: Parameters<typeof shopApp>[0] = {},
  layers: Readonly<Record<string, { dir: string }>> = STORE,
) =>
  new StateDocs(shopApp(options), CodePaths.of(defaultLayout(layers), files));

const filesOf = (docs: StateDocs): Files =>
  new Map(docs.files().map((f) => [f.path, f.text]));

describe('StateDocs: «Код:» на странице узла', () => {
  test('UC с файлами в domain и backend: строка «Код:» сразу после описания, до первого раздела, Def раньше реализации', () => {
    const text = page(
      filesOf(
        stateOf([TODO_CODE.ucBackend, TODO_CODE.ucDomain, TODO_CODE.arDomain]),
      ),
      CREATE_TASK,
    );
    const line = codeLine(TODO_CODE.ucDomain, TODO_CODE.ucBackend);
    expect(text.split('\n').find((l) => l.startsWith('Код:'))).toBe(line);
    expect(text).toContain(`${TASK_DESCRIPTION}\n\n${line}\n\n## `);
    expect(at(text, TASK_DESCRIPTION)).toBeLessThan(at(text, /^Код:/m));
    expect(at(text, /^Код:/m)).toBeLessThan(at(text, '\n## '));
    expect(at(text, TODO_CODE.ucDomain)).toBeLessThan(
      at(text, TODO_CODE.ucBackend),
    );
  });

  test('UC без файлов: строки «Код:» нет, узел в промахах с причинами по слотам', () => {
    const docs = stateOf([]);
    expect(page(filesOf(docs), CREATE_TASK)).not.toMatch(/^Код:/m);
    const miss = docs
      .codeCoverage()
      .misses.find((m) => m.id === 'example/todo/createTask');
    expect(miss?.reasons).toEqual([NO_UC_DOMAIN, NO_UC_BACKEND]);
  });

  test('UC только в domain: один путь, в промахах — причина слота backend', () => {
    const docs = stateOf([TODO_CODE.ucDomain]);
    expect(lineWith(page(filesOf(docs), CREATE_TASK), 'Код:')).toBe(
      codeLine(TODO_CODE.ucDomain),
    );
    const miss = docs
      .codeCoverage()
      .misses.find((m) => m.id === 'example/todo/createTask');
    expect(miss?.reasons).toEqual([NO_UC_BACKEND]);
  });

  test('два кандидата в слоте: слот не пишется, причина «несколько» с обоими путями', () => {
    const upper = 'src/platform/domain/todo/Zeta/uc/create-task.uc.ts';
    const lower = 'src/platform/domain/todo/alpha/uc/create-task.uc.ts';
    const docs = stateOf([lower, upper, TODO_CODE.ucBackend]);
    const text = page(filesOf(docs), CREATE_TASK);
    expect(text.split('\n').find((l) => l.startsWith('Код:'))).toBe(
      codeLine(TODO_CODE.ucBackend),
    );
    expect(text).not.toContain(upper);
    expect(text).not.toContain(lower);
    const miss = docs
      .codeCoverage()
      .misses.find((m) => m.id === 'example/todo/createTask');
    expect(miss?.reasons).toEqual([
      `несколько \`*.uc.ts\` для «createTask»: ${upper}, ${lower}`,
    ]);
  });

  test('модуль: domain и backend `todo.module.ts` на странице модуля, строки Def: больше нет', () => {
    const text = page(
      filesOf(stateOf([TODO_CODE.moduleBackend, TODO_CODE.moduleDomain])),
      'example/todo/index.md',
    );
    expect(text.split('\n').find((l) => l.startsWith('Код:'))).toBe(
      codeLine(TODO_CODE.moduleDomain, TODO_CODE.moduleBackend),
    );
    expect(text).not.toContain('Def: `');
    expect(at(text, 'Учебный модуль DMG')).toBeLessThan(at(text, /^Код:/m));
    expect(at(text, /^Код:/m)).toBeLessThan(at(text, '\n## '));
  });

  test('модуль с external: true и его потомки не ищутся: ни в «всего», ни в промахах', () => {
    const docs = new StateDocs({ def: LegacyAppDef }, CodePaths.empty());
    const { total, misses } = docs.codeCoverage();
    const missIds = misses.map((miss) => miss.id);
    expect(missIds).toEqual(['legacy-app/legacy', 'legacy-app/legacy/thing']);
    expect(total).toBe(2);
  });

  test('агрегат: `<имя>.ar.ts` на странице агрегата', () => {
    const text = page(
      filesOf(stateOf([TODO_CODE.arDomain])),
      'example/todo/task.md',
    );
    expect(text.split('\n').find((l) => l.startsWith('Код:'))).toBe(
      codeLine(TODO_CODE.arDomain),
    );
  });

  test('вид без объявления `code` (страница магазина) «Кода:» не получает, даже если файл по имени есть', () => {
    const docs = stateOf(['src/shop/food/items/bread.item.ts']);
    expect(page(filesOf(docs), 'shop/food/bread.md')).not.toMatch(/^Код:/m);
    expect(page(filesOf(docs), 'annex/inbox/memo1.md')).not.toMatch(/^Код:/m);
  });

  test('каталоги событий и ошибок «Код» не получают', () => {
    const files = filesOf(stateOf(Object.values(TODO_CODE)));
    const catalogs = [...files.keys()].filter((path) =>
      /(^|\/)(events|errors)\.md$/.test(path),
    );
    expect(catalogs).toHaveLength(4);
    for (const path of catalogs) {
      expect(page(files, path), path).not.toMatch(/^Код:/m);
      expect(page(files, path), path).not.toContain('| Код |');
    }
  });
});

describe('StateDocs: колонка «Код» в таблицах ER и Job', () => {
  const MODULE = 'example/todo/index.md';
  const HEADER = '| Узел | Описание | Свойства | Связи | Код |';

  test('у ER и Job есть пути — колонка «Код» последней, пути domain и backend через `, `', () => {
    const files = filesOf(
      stateOf([
        TODO_CODE.erBackend,
        TODO_CODE.erDomain,
        TODO_CODE.jobDomain,
        TODO_CODE.jobBackend,
      ]),
    );
    const text = page(files, MODULE);
    expect(text.split('\n').filter((l) => l === HEADER)).toHaveLength(2);
    const er = cellsOf(rowWith(text, 'releaseRemovedUserTasks'));
    expect(er).toHaveLength(5);
    expect(er[4]).toBe(`\`${TODO_CODE.erDomain}\`, \`${TODO_CODE.erBackend}\``);
    const job = cellsOf(rowWith(text, 'archiveDoneTasks'));
    expect(job[4]).toBe(
      `\`${TODO_CODE.jobDomain}\`, \`${TODO_CODE.jobBackend}\``,
    );
  });

  test('ни у одной строки таблицы нет пути — колонки нет, таблица прежняя', () => {
    const text = page(filesOf(stateOf([TODO_CODE.ucDomain])), MODULE);
    expect(text).toContain('| Узел | Описание | Свойства | Связи |');
    expect(text).not.toContain('| Код |');
    expect(cellsOf(rowWith(text, 'archiveDoneTasks'))).toHaveLength(4);
  });

  test('путь у одной строки таблицы — у остальных пустая ячейка', () => {
    const docs = stateOf(['src/shop/tools/sale.tag.ts'], {
      docs: [{ kind: 'tag', layout: 'row', code: tagCode }],
    });
    const text = page(filesOf(docs), 'shop/tools/index.md');
    expect(text).toContain(HEADER);
    expect(cellsOf(rowWith(text, '`shop/tools/sale`'))[4]).toBe(
      '`src/shop/tools/sale.tag.ts`',
    );
    expect(cellsOf(rowWith(text, '`shop/tools/blank`'))[4]).toBe('');
  });

  test('таблица доменных правил на странице агрегата колонки «Код» не получает', () => {
    const text = page(
      filesOf(stateOf(Object.values(TODO_CODE))),
      'example/todo/task.md',
    );
    expect(text).not.toContain('| Код |');
  });
});

describe('StateDocs: детерминизм и совместимость', () => {
  test('два прогона дают одно и то же; перестановка входного списка файлов вывод не меняет', () => {
    const files = Object.values(TODO_CODE);
    const straight = stateOf(files);
    const reversed = stateOf([...files].reverse());
    expect(straight.files()).toEqual(straight.files());
    expect(reversed.files()).toEqual(straight.files());
    expect(reversed.codeCoverage()).toEqual(straight.codeCoverage());
  });

  test('`new StateDocs(app)` без индекса: «Кода:» нигде, колонки нет, промахи — все узлы с `code`', () => {
    const docs = new StateDocs(shopApp());
    for (const file of docs.files()) {
      expect(file.text, file.path).not.toMatch(/^Код:/m);
      expect(file.text, file.path).not.toContain('| Код |');
    }
    const { total, misses } = docs.codeCoverage();
    expect(total).toBe(DOMAIN_IDS.length);
    expect(misses.map((miss) => miss.id)).toEqual(DOMAIN_IDS);
    for (const miss of misses) expect(miss.reasons.length).toBeGreaterThan(0);
  });

  test('промахи — по `id` в кодовых единицах, у каждого причины в порядке слотов', () => {
    const { misses } = stateOf([]).codeCoverage();
    const found = misses.map((miss) => miss.id);
    expect(found).toEqual([...found].sort());
    const uc = misses.find((m) => m.id === 'example/todo/createTask');
    expect(uc?.reasons).toEqual([NO_UC_DOMAIN, NO_UC_BACKEND]);
    const mod = misses.find((m) => m.id === 'example/todo');
    expect(mod?.reasons).toEqual([
      'нет `*.module.ts` для «todo» под src/platform/domain/todo',
      'нет `*.module.ts` для «todo» под src/backend/todo',
    ]);
  });

  test('«всего» не зависит от найденных файлов, найденные узлы уходят из промахов', () => {
    const none = stateOf([]).codeCoverage();
    const some = stateOf(Object.values(TODO_CODE)).codeCoverage();
    expect(some.total).toBe(none.total);
    expect(some.misses.length).toBeLessThan(none.misses.length);
    expect(some.misses.map((miss) => miss.id)).not.toContain(
      'example/todo/task',
    );
  });
});

describe('StateDocs: `code` от поставщика графа', () => {
  const BREAD = 'src/shop/food/items/bread.item.ts';

  test('страничный вид: `code` через место слоя, модуль, имя, суффикс и within', () => {
    const docs = stateOf([BREAD], {
      docs: [{ kind: 'item', code: itemCode }],
    });
    expect(lineWith(page(filesOf(docs), 'shop/food/bread.md'), 'Код:')).toBe(
      codeLine(BREAD),
    );
    expect(page(filesOf(docs), 'shop/food/milk.md')).not.toMatch(/^Код:/m);
  });

  test('отсутствие файла у вида поставщика — промах с причиной', () => {
    const docs = stateOf([BREAD], {
      docs: [{ kind: 'item', code: itemCode }],
    });
    const { misses } = docs.codeCoverage();
    const milk = misses.find((m) => m.id === 'shop/food/milk');
    expect(milk?.reasons).toHaveLength(1);
    expect(milk?.reasons[0]).toContain('нет `*.item.ts` для «milk»');
    expect(misses.map((m) => m.id)).not.toContain('shop/food/bread');
  });

  test('строчный вид поставщика: строки входят в «всего», без файла — в промахах', () => {
    const docs = stateOf(['src/shop/tools/sale.tag.ts'], {
      docs: [{ kind: 'tag', layout: 'row', code: tagCode }],
    });
    const { total, misses } = docs.codeCoverage();
    expect(total).toBe(DOMAIN_IDS.length + 5);
    expect(misses.map((m) => m.id)).toContain('shop/tools/blank');
    expect(misses.map((m) => m.id)).not.toContain('shop/tools/sale');
  });

  test('слой не из layers — причина в промахе, исключения нет, страница без «Кода:»', () => {
    const ghost = {
      kind: 'item',
      code: (node: GraphNode, lookup: GraphDocsCode) =>
        lookup.find({
          place: { layer: 'ghost' },
          module: 'food',
          name: last(node),
          suffix: 'item',
        }),
    };
    const docs = stateOf([BREAD], { docs: [ghost] });
    expect(page(filesOf(docs), 'shop/food/bread.md')).not.toMatch(/^Код:/m);
    const bread = docs
      .codeCoverage()
      .misses.find((m) => m.id === 'shop/food/bread');
    expect(bread?.reasons).toEqual(['слой «ghost» не задан в layers']);
  });

  test('optional: отсутствие файла — не промах, «несколько» — промах; найденный путь остаётся на странице', () => {
    const note = (name: string) => `src/shop/food/notes/${name}/milk.note.ts`;
    const files = [
      BREAD,
      'src/shop/food/items/milk.item.ts',
      note('a'),
      note('b'),
    ];
    const withNote: GraphDocsKind = {
      kind: 'item',
      code: (node, lookup) => [
        ...itemCode(node, lookup),
        ...lookup.find({
          place: { layer: 'store' },
          module: node.id.split('/')[1] ?? '',
          name: last(node),
          suffix: 'note',
          optional: true,
        }),
      ],
    };
    const docs = stateOf(files, { docs: [withNote] });
    const { misses } = docs.codeCoverage();
    expect(misses.map((m) => m.id)).not.toContain('shop/food/bread');
    const milk = misses.find((m) => m.id === 'shop/food/milk');
    expect(milk?.reasons).toHaveLength(1);
    expect(milk?.reasons[0]).toContain('несколько `*.note.ts` для «milk»');
    expect(lineWith(page(filesOf(docs), 'shop/food/milk.md'), 'Код:')).toBe(
      codeLine('src/shop/food/items/milk.item.ts'),
    );
  });

  test('`code` вернул `undefined` — узел не ищется: ни «Кода:», ни во «всего», ни в промахах', () => {
    const onlyBread: GraphDocsKind = {
      kind: 'item',
      code: (node, lookup) =>
        last(node) === 'bread' ? itemCode(node, lookup) : undefined,
    };
    const docs = stateOf([], { docs: [onlyBread] });
    const { total, misses } = docs.codeCoverage();
    expect(total).toBe(DOMAIN_IDS.length + 1);
    expect(misses.map((m) => m.id)).toContain('shop/food/bread');
    expect(misses.map((m) => m.id)).not.toContain('shop/food/milk');
    expect(page(filesOf(docs), 'shop/food/milk.md')).not.toMatch(/^Код:/m);
  });

  test('`code` вызывается методом объявления: `this` — объявление', () => {
    class ItemDocs implements GraphDocsKind {
      readonly kind = 'item';
      private readonly suffix = 'item';

      code(node: GraphNode, lookup: GraphDocsCode): readonly string[] {
        return lookup.find({
          place: { layer: 'store' },
          module: node.id.split('/')[1] ?? '',
          name: last(node),
          suffix: this.suffix,
          within: 'items',
        });
      }
    }
    const docs = stateOf([BREAD], { docs: [new ItemDocs()] });
    expect(lineWith(page(filesOf(docs), 'shop/food/bread.md'), 'Код:')).toBe(
      codeLine(BREAD),
    );
  });

  test('повторы и порядок в ответе `code`: без дублей, порядок сохранён', () => {
    const repeated: GraphDocsKind = {
      kind: 'item',
      code: () => ['b/x.ts', 'a/y.ts', 'b/x.ts'],
    };
    const text = page(
      filesOf(stateOf([], { docs: [repeated] })),
      'shop/food/bread.md',
    );
    expect(text.split('\n').find((l) => l.startsWith('Код:'))).toBe(
      codeLine('b/x.ts', 'a/y.ts'),
    );
  });

  test('код узла вычисляется один раз за все файлы и подсчёты', () => {
    const calls = new Map<string, number>();
    const counted: GraphDocsKind = {
      kind: 'item',
      code: (node, lookup) => {
        calls.set(node.id, (calls.get(node.id) ?? 0) + 1);
        return itemCode(node, lookup);
      },
    };
    const docs = stateOf([BREAD], { docs: [counted] });
    docs.files();
    docs.codeCoverage();
    docs.files();
    docs.codeCoverage();
    expect(calls.get('shop/food/bread')).toBe(1);
    expect(calls.get('shop/food/milk')).toBe(1);
  });
});
