import { describe, expect, test } from 'bun:test';
import { GenLayout } from '../../gen/layout';
import type { LayerPlace } from '../../gen/project-config.types';
import { CodePaths } from './code-paths';
import { defaultLayout, TODO_CODE } from './docs.test-kit';
import type {
  GraphDocsCode,
  GraphDocsCodeQuery,
  GraphDocsRootQuery,
} from './graph-docs.types';

const UC_DOMAIN: GraphDocsCodeQuery = {
  place: 'domain',
  module: 'todo',
  name: 'createTask',
  suffix: 'uc',
};

const STORE = { store: { dir: 'src/shop/{m}' } } as const;

const lookupOf = (
  files: readonly string[],
  layers: Readonly<Record<string, LayerPlace>> = {},
) => CodePaths.of(defaultLayout(layers), files).lookup();

describe('CodePaths.of: поиск файла слота', () => {
  test('место domain и backend — путь от корня через /, без ./', () => {
    const lookup = lookupOf([TODO_CODE.ucDomain, TODO_CODE.ucBackend]);
    expect(lookup.find(UC_DOMAIN)).toEqual([TODO_CODE.ucDomain]);
    expect(lookup.find({ ...UC_DOMAIN, place: 'backend' })).toEqual([
      TODO_CODE.ucBackend,
    ]);
    expect(lookup.misses()).toEqual([]);
  });

  test('база файла равна имени как есть — `task.ar.ts` для `task`', () => {
    const lookup = lookupOf([TODO_CODE.arDomain]);
    expect(
      lookup.find({
        place: 'domain',
        module: 'todo',
        name: 'task',
        suffix: 'ar',
      }),
    ).toEqual([TODO_CODE.arDomain]);
  });

  test('база не kebab-имя — файл не берётся, даже если совпал с именем', () => {
    const lookup = lookupOf([
      'src/platform/domain/todo/task/uc/createTask.uc.ts',
    ]);
    expect(lookup.find(UC_DOMAIN)).toEqual([]);
    expect(lookup.misses()).toHaveLength(1);
  });

  test('суффикс с дефисом: `todo.ui-module.ts` найден по `ui-module`, по `module` — нет', () => {
    const file = 'src/platform/domain/todo/todo.ui-module.ts';
    const query = {
      place: 'domain',
      module: 'todo',
      name: 'todo',
      suffix: 'ui-module',
    } as const;
    expect(lookupOf([file]).find(query)).toEqual([file]);
    expect(lookupOf([file]).find({ ...query, suffix: 'module' })).toEqual([]);
  });

  test('`*.uc.test.ts` и файл другого суффикса не берутся', () => {
    const lookup = lookupOf([
      'src/platform/domain/todo/task/uc/create-task.uc.test.ts',
      'src/platform/domain/todo/task/er/create-task.er.ts',
      'src/platform/domain/todo/task/uc/create-task.uc.js',
    ]);
    expect(lookup.find(UC_DOMAIN)).toEqual([]);
  });

  test('каталог места не принимает соседа с общим префиксом: `todo` и `todo-extra/`', () => {
    const lookup = lookupOf([
      'src/platform/domain/todo-extra/task/uc/create-task.uc.ts',
    ]);
    expect(lookup.find(UC_DOMAIN)).toEqual([]);
  });

  test('поиск рекурсивный: файл на любой глубине под каталогом места', () => {
    const deep = 'src/platform/domain/todo/a/b/c/uc/create-task.uc.ts';
    expect(lookupOf([deep]).find(UC_DOMAIN)).toEqual([deep]);
  });

  test('слой поставщика: место `{ layer }` ищет под каталогом слоя модуля', () => {
    const file = 'src/shop/food/bread.item.ts';
    const lookup = lookupOf([file, 'src/shop/tools/bread.item.ts'], STORE);
    expect(
      lookup.find({
        place: { layer: 'store' },
        module: 'food',
        name: 'bread',
        suffix: 'item',
      }),
    ).toEqual([file]);
  });

  test('within сужает поиск подпапкой каталога места; соседняя подпапка с общим префиксом не берётся', () => {
    const inside = 'src/shop/food/items/bread.item.ts';
    const lookup = lookupOf(
      [
        inside,
        'src/shop/food/items-old/bread.item.ts',
        'src/shop/food/other/bread.item.ts',
      ],
      STORE,
    );
    const query = {
      place: { layer: 'store' },
      module: 'food',
      name: 'bread',
      suffix: 'item',
    } as const;
    expect(lookup.find({ ...query, within: 'items' })).toEqual([inside]);
    expect(lookup.misses()).toEqual([]);
  });
});

describe('CodeLookup: промахи и причины', () => {
  test('нет файла — пустой ответ и причина с суффиксом, именем и каталогом', () => {
    const lookup = lookupOf([]);
    expect(lookup.find(UC_DOMAIN)).toEqual([]);
    expect(lookup.misses()).toEqual([
      'нет `*.uc.ts` для «createTask» под src/platform/domain/todo',
    ]);
  });

  test('два кандидата — пустой ответ, причина «несколько» с путями по кодовым единицам', () => {
    const upper = 'src/platform/domain/todo/Zeta/uc/create-task.uc.ts';
    const lower = 'src/platform/domain/todo/alpha/uc/create-task.uc.ts';
    const lookup = lookupOf([lower, upper]);
    expect(lookup.find(UC_DOMAIN)).toEqual([]);
    expect(lookup.misses()).toEqual([
      `несколько \`*.uc.ts\` для «createTask»: ${upper}, ${lower}`,
    ]);
  });

  test('порядок входного списка не меняет ни ответ, ни причины', () => {
    const files = [
      'src/platform/domain/todo/b/uc/create-task.uc.ts',
      'src/platform/domain/todo/a/uc/create-task.uc.ts',
      TODO_CODE.arDomain,
    ];
    const run = (list: readonly string[]) => {
      const lookup = lookupOf(list);
      return [lookup.find(UC_DOMAIN), lookup.misses()];
    };
    expect(run([...files].reverse())).toEqual(run(files));
  });

  test('имена, совпавшие через camelCase у разных kebab-баз (`a-1b` и `a1b`), — «несколько»', () => {
    const lookup = lookupOf([
      'src/platform/domain/todo/uc/a-1b.uc.ts',
      'src/platform/domain/todo/uc/a1b.uc.ts',
    ]);
    expect(lookup.find({ ...UC_DOMAIN, name: 'a1b' })).toEqual([]);
    expect(lookup.misses()[0]).toContain('несколько `*.uc.ts` для «a1b»');
  });

  test('слой не из layerNames() — причина, а не исключение', () => {
    const lookup = lookupOf([], STORE);
    const query = {
      place: { layer: 'ghost' },
      module: 'food',
      name: 'bread',
      suffix: 'item',
    } as const;
    expect(() => lookup.find(query)).not.toThrow();
    expect(lookup.find(query)).toEqual([]);
    expect(lookup.misses()).toContain('слой «ghost» не задан в layers');
  });

  test('optional: отсутствие файла — не промах', () => {
    const lookup = lookupOf([]);
    expect(lookup.find({ ...UC_DOMAIN, optional: true })).toEqual([]);
    expect(lookup.misses()).toEqual([]);
  });

  test('optional: «несколько» — промах, как у обязательного слота', () => {
    const lookup = lookupOf([
      'src/platform/domain/todo/a/create-task.uc.ts',
      'src/platform/domain/todo/b/create-task.uc.ts',
    ]);
    expect(lookup.find({ ...UC_DOMAIN, optional: true })).toEqual([]);
    expect(lookup.misses()).toHaveLength(1);
    expect(lookup.misses()[0]).toContain('несколько `*.uc.ts`');
  });

  test('причины — в порядке вызовов find', () => {
    const lookup = lookupOf([]);
    lookup.find(UC_DOMAIN);
    lookup.find({ ...UC_DOMAIN, place: 'backend' });
    expect(lookup.misses()).toEqual([
      'нет `*.uc.ts` для «createTask» под src/platform/domain/todo',
      'нет `*.uc.ts` для «createTask» под src/backend/todo',
    ]);
  });

  test('lookup() — свежий поиск на узел: промахи одного не попадают в другой', () => {
    const paths = CodePaths.of(defaultLayout(), []);
    const first = paths.lookup();
    first.find(UC_DOMAIN);
    expect(first.misses()).toHaveLength(1);
    expect(paths.lookup().misses()).toEqual([]);
  });
});

describe('CodePaths.empty', () => {
  test('ничего не найдено, исключения нет', () => {
    const lookup = CodePaths.empty().lookup();
    expect(lookup.find(UC_DOMAIN)).toEqual([]);
    expect(lookup.find({ ...UC_DOMAIN, place: { layer: 'any' } })).toEqual([]);
  });
});

describe('CodePaths.of: место «корень домена»', () => {
  const PATH_PROCESS: GraphDocsRootQuery = {
    place: 'domainRoot',
    within: 'processes',
    name: 'taskPath',
    suffix: 'process',
  };
  const ROOT = 'src/platform/domain/processes/task-path.process.ts';

  test('файл прямо в processes/; kebab; каталог до `{m}`', () => {
    const lookup = lookupOf([ROOT]);
    expect(lookup.find(PATH_PROCESS)).toEqual([ROOT]);
    expect(lookup.find({ ...PATH_PROCESS, name: 'task-path' })).toEqual([ROOT]);
    expect(lookup.misses()).toEqual([]);
  });

  test('раскладка `packages/{m}/domain` — корень `packages`', () => {
    const layout = new GenLayout(
      { domain: 'packages/{m}/domain', backend: 'packages/{m}/src' },
      '.',
    );
    const file = 'packages/processes/task-path.process.ts';
    const lookup = CodePaths.of(layout, [file]).lookup();
    expect(lookup.find(PATH_PROCESS)).toEqual([file]);
  });

  test.each([
    ['./src/d/{m}/', 'src/d/processes/task-path.process.ts'],
    ['{m}/domain', 'processes/task-path.process.ts'],
  ])('каталог домена `%s` — файл `%s`', (dir, file) => {
    const layout = {
      domainDir: (module: string) => dir.replace('{m}', module),
      backendDir: () => 'src/backend',
      layerDir: () => 'src/layer',
      layerNames: () => [],
    };
    expect(CodePaths.of(layout, [file]).lookup().find(PATH_PROCESS)).toEqual([
      file,
    ]);
  });

  test('корень, модуль и подпапка processes/ — промах', () => {
    const lookup = lookupOf([
      'src/platform/domain/task-path.process.ts',
      'src/platform/domain/todo/task-path.process.ts',
      'src/platform/domain/processes/sub/task-path.process.ts',
    ]);
    expect(lookup.find(PATH_PROCESS)).toEqual([]);
    expect(lookup.misses()).toEqual([
      'нет `*.process.ts` для «taskPath» под src/platform/domain/processes',
    ]);
  });

  test('тип: вне модулей читается только processes/', () => {
    // @ts-expect-error — другой подпапки `docs gen` не сканирует
    const other: GraphDocsRootQuery = { ...PATH_PROCESS, within: 'other' };
    expect(other.place).toBe('domainRoot');
  });

  test('optional — не промах', () => {
    const lookup = lookupOf([]);
    expect(lookup.find({ ...PATH_PROCESS, optional: true })).toEqual([]);
    expect(lookup.misses()).toEqual([]);
  });

  test('без раскладки — промах', () => {
    const lookup = CodePaths.empty().lookup();
    expect(lookup.find(PATH_PROCESS)).toEqual([]);
    expect(lookup.misses()).toHaveLength(1);
  });

  test('тип: прежняя реализация `find(query: GraphDocsCodeQuery)` компилируется', () => {
    class Recording implements GraphDocsCode {
      readonly layers: string[] = [];

      find(query: GraphDocsCodeQuery): readonly string[] {
        if (query.place !== 'domain' && query.place !== 'backend') {
          this.layers.push(query.place.layer);
        }
        return [];
      }
    }
    const recording = new Recording();
    recording.find({ ...UC_DOMAIN, place: { layer: 'store' } });
    expect(recording.layers).toEqual(['store']);
  });
});
