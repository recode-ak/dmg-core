import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectConfig, ProjectConfigError } from './project-config';

const PREFIX = '.dmg/config.json: ';

/** Сообщение отказа `parse`; сам отказ — `ProjectConfigError` */
function refusal(json: unknown): string {
  try {
    ProjectConfig.parse(json);
  } catch (error) {
    expect(error).toBeInstanceOf(ProjectConfigError);
    return (error as Error).message;
  }
  throw new Error('ожидался отказ');
}

const gen = (json: unknown) => ProjectConfig.parse({ gen: json }).gen;
const genRefusal = (json: unknown) => refusal({ gen: json });

const MONOREPO = {
  domain: 'domain/src/{m}',
  backend: 'modules/{m}/src',
  domainImport: '@acme/domain/{m}',
  package: '@acme/{m}',
};

let root: string;
const put = (path: string, text: string) => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'project-config-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('read', () => {
  test('нет файлов — undefined', async () => {
    expect(await ProjectConfig.read(root)).toBe(undefined);
  });

  test('конфиг с providers, layers и gen — значения как есть, шаблоны не раскрыты', async () => {
    put(
      '.dmg/config.json',
      JSON.stringify({
        providers: ['acme-ui'],
        layers: {
          ui: { dir: 'frontend/{m}/src', package: '@acme/fe-{m}' },
          tools: { dir: 'tools' },
        },
        gen: MONOREPO,
      }),
    );
    const config = await ProjectConfig.read(root);
    expect(config?.providers).toEqual(['acme-ui']);
    expect(config?.layers).toEqual({
      ui: { dir: 'frontend/{m}/src', package: '@acme/fe-{m}' },
      tools: { dir: 'tools' },
    });
    expect(config?.gen).toEqual(MONOREPO);
  });

  test('есть dmg-core.json — отказ с обоими путями', async () => {
    put('dmg-core.json', '{}');
    const error = await ProjectConfig.read(root).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProjectConfigError);
    expect((error as Error).message).toBe(
      'dmg-core.json переименован в .dmg/config.json — перенеси файл',
    );
  });

  test('оба файла — тот же отказ, новый конфиг не побеждает', async () => {
    put('dmg-core.json', '{}');
    put('.dmg/config.json', '{}');
    const error = await ProjectConfig.read(root).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProjectConfigError);
    expect((error as Error).message).toBe(
      'dmg-core.json переименован в .dmg/config.json — перенеси файл',
    );
  });

  test('битый JSON — отказ с префиксом файла', async () => {
    put('.dmg/config.json', '{ "gen": ');
    const error = await ProjectConfig.read(root).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProjectConfigError);
    expect((error as Error).message).toStartWith(PREFIX);
  });
});

// Синхронное чтение — для проверок архитектуры (`ArchChecker` синхронный):
// тот же разбор и те же отказы, что у `read`.
describe('readSync', () => {
  test('нет файлов — undefined', () => {
    expect(ProjectConfig.readSync(root)).toBe(undefined);
  });

  test('конфиг с graph.app — та же форма, что у read', async () => {
    put('.dmg/config.json', JSON.stringify({ graph: { app: 'app.graph.ts' } }));
    expect(ProjectConfig.readSync(root)).toEqual(
      await ProjectConfig.read(root),
    );
    expect(ProjectConfig.readSync(root)?.graph?.app).toBe('app.graph.ts');
  });

  test('есть dmg-core.json — тот же отказ, что у read', () => {
    put('dmg-core.json', '{}');
    expect(() => ProjectConfig.readSync(root)).toThrow(
      new ProjectConfigError(
        'dmg-core.json переименован в .dmg/config.json — перенеси файл',
      ),
    );
  });

  test('битый JSON — отказ с префиксом файла', () => {
    put('.dmg/config.json', '{ "gen": ');
    expect(() => ProjectConfig.readSync(root)).toThrow(PREFIX);
  });
});

describe('parse: общая форма', () => {
  test('пустой объект — значения по умолчанию', () => {
    const config = ProjectConfig.parse({});
    expect(config.providers).toEqual([]);
    expect(config.layers).toEqual({});
    expect(config.gen).toEqual(ProjectConfig.genDefaults);
    expect(config.docs).toBe(undefined);
    expect(config.graph).toBe(undefined);
  });

  test('не объект — отказ с полем', () => {
    expect(refusal([])).toBe(`${PREFIX}конфиг — объект`);
    expect(refusal(null)).toBe(`${PREFIX}конфиг — объект`);
    expect(refusal('gen')).toBe(`${PREFIX}конфиг — объект`);
  });

  test('неизвестное поле верхнего уровня', () => {
    expect(refusal({ extra: 1 })).toBe(`${PREFIX}неизвестное поле «extra»`);
  });

  test('конфиг монорепо: семь ключей gen', () => {
    const monorepo = {
      gen: {
        kernel: 'platform/kernel/src',
        domain: 'platform/domain/src/{m}',
        backend: 'backend/{m}/src',
        assembly: 'runners/assembly/src',
        domainImport: '@acme/domain/{m}',
        package: '@acme/be-{m}',
        appDef: 'platform/domain/src/acme.app.ts',
      },
    };
    const config = ProjectConfig.parse(monorepo);
    expect(config.gen).toEqual(monorepo.gen);
    expect(config.providers).toEqual([]);
    expect(config.layers).toEqual({});
  });
});

describe('parse: providers', () => {
  test('список поставщиков — как есть', () => {
    expect(
      ProjectConfig.parse({ providers: ['acme-ui', 'acme-ops'] }).providers,
    ).toEqual(['acme-ui', 'acme-ops']);
    expect(ProjectConfig.parse({ providers: [] }).providers).toEqual([]);
  });

  test.each([
    ['не массив', 'acme-ui'],
    ['не строка в списке', ['acme-ui', 1]],
    ['пустая строка', ['']],
    ['повтор', ['acme-ui', 'acme-ui']],
    ['dmg-core в списке', ['acme-ui', 'dmg-core']],
  ])('отказ: %s', (_name, providers) => {
    expect(refusal({ providers })).toStartWith(`${PREFIX}providers`);
  });
});

describe('parse: layers', () => {
  test('место слоя: dir, package при dir на /src, {m} в package при {m} в dir', () => {
    const layers = {
      ui: { dir: 'frontend/{m}/src', package: '@acme/fe-{m}' },
      one: { dir: 'shared/src', package: '@acme/shared' },
      tools: { dir: 'tools' },
    };
    expect(ProjectConfig.parse({ layers }).layers).toEqual(layers);
  });

  test('не объект — отказ', () => {
    for (const layers of [[], 'ui', null, 1]) {
      expect(refusal({ layers })).toStartWith(`${PREFIX}layers`);
    }
  });

  test('место слоя не объект — отказ с именем слоя', () => {
    expect(refusal({ layers: { ui: 'frontend' } })).toStartWith(
      `${PREFIX}layers.ui`,
    );
    expect(refusal({ layers: { ui: ['frontend'] } })).toStartWith(
      `${PREFIX}layers.ui`,
    );
  });

  test('лишний ключ — неизвестное поле с путём', () => {
    expect(refusal({ layers: { ui: { dir: 'ui', root: '.' } } })).toBe(
      `${PREFIX}неизвестное поле «layers.ui.root»`,
    );
  });

  test('dir: нет, не строка или пустая — отказ с полем', () => {
    for (const place of [{}, { dir: 1 }, { dir: '' }]) {
      expect(refusal({ layers: { ui: place } })).toStartWith(
        `${PREFIX}layers.ui.dir`,
      );
    }
  });

  test('package не строка или пустая — отказ с полем', () => {
    for (const pkg of [1, '']) {
      expect(
        refusal({ layers: { ui: { dir: 'ui/src', package: pkg } } }),
      ).toStartWith(`${PREFIX}layers.ui.package`);
    }
  });

  test('package без /src в конце dir — отказ', () => {
    expect(
      refusal({ layers: { ui: { dir: 'frontend/ui', package: '@acme/ui' } } }),
    ).toStartWith(`${PREFIX}layers.ui.package`);
  });

  test('{m} в package без {m} в dir — отказ', () => {
    expect(
      refusal({
        layers: { ui: { dir: 'frontend/src', package: '@acme/fe-{m}' } },
      }),
    ).toStartWith(`${PREFIX}layers.ui.package`);
  });
});

describe('parse: gen', () => {
  test('шаблоны поверх значений по умолчанию', () => {
    expect(gen({ backend: 'p/{m}' })).toEqual({
      domain: 'src/platform/domain/{m}',
      backend: 'p/{m}',
    });
  });

  test('genDefaults — домен и реализация по умолчанию', () => {
    expect(ProjectConfig.genDefaults).toEqual({
      domain: 'src/platform/domain/{m}',
      backend: 'src/backend/{m}',
    });
  });

  test('ошибки с полем', () => {
    expect(genRefusal([])).toBe(`${PREFIX}gen — объект`);
    expect(genRefusal({ domain: 'src/domain' })).toBe(
      `${PREFIX}gen.domain — шаблон пути с {m}`,
    );
    expect(genRefusal({ backend: 'src/app' })).toBe(
      `${PREFIX}gen.backend — шаблон пути с {m}`,
    );
    expect(genRefusal({ domain: 1 })).toBe(
      `${PREFIX}gen.domain — шаблон пути с {m}`,
    );
    expect(genRefusal({ domainImport: 1 })).toBe(
      `${PREFIX}gen.domainImport — шаблон с {m}`,
    );
    expect(genRefusal({ root: '.' })).toBe(
      `${PREFIX}неизвестное поле «gen.root»`,
    );
  });

  test('старые ключи: ошибка с новым именем, раньше неизвестного поля', () => {
    expect(genRefusal({ app: 'src/backend/{m}' })).toBe(
      `${PREFIX}gen.app переименован в gen.backend`,
    );
    expect(genRefusal({ compositionRoot: 'src/app' })).toBe(
      `${PREFIX}gen.compositionRoot переименован в gen.assembly`,
    );
    expect(genRefusal({ root: '.', app: 'p/{m}' })).toBe(
      `${PREFIX}gen.app переименован в gen.backend`,
    );
  });

  test('gen.package: шаблон имени пакета модуля', () => {
    expect(gen(MONOREPO)).toEqual(MONOREPO);
  });

  test('ошибки gen.package', () => {
    expect(genRefusal({ ...MONOREPO, package: '@acme/todo' })).toBe(
      `${PREFIX}gen.package — шаблон имени пакета с {m}`,
    );
    expect(genRefusal({ ...MONOREPO, package: 1 })).toBe(
      `${PREFIX}gen.package — шаблон имени пакета с {m}`,
    );
    expect(genRefusal({ ...MONOREPO, backend: 'modules/{m}' })).toBe(
      `${PREFIX}gen.package — gen.backend должен оканчиваться на /src`,
    );
    const { domainImport: _, ...noImport } = MONOREPO;
    expect(genRefusal(noImport)).toBe(
      `${PREFIX}gen.package — нужен gen.domainImport`,
    );
  });

  test('gen.assembly: каталог сборки без {m}', () => {
    expect(gen({ assembly: 'app/src' }).assembly).toBe('app/src');
    expect(genRefusal({ assembly: 'a/{m}' })).toBe(
      `${PREFIX}gen.assembly — путь каталога без {m}`,
    );
    expect(genRefusal({ assembly: 1 })).toBe(
      `${PREFIX}gen.assembly — путь каталога без {m}`,
    );
  });

  test('gen.kernel: каталог kernel без {m}', () => {
    expect(gen({ kernel: 'platform/kernel' }).kernel).toBe('platform/kernel');
    expect(genRefusal({ kernel: 'k/{m}' })).toBe(
      `${PREFIX}gen.kernel — путь каталога без {m}`,
    );
    expect(genRefusal({ kernel: 1 })).toBe(
      `${PREFIX}gen.kernel — путь каталога без {m}`,
    );
  });

  test('gen.appDef: путь файла AppDef без {m}', () => {
    expect(gen({ appDef: 'src/domain/acme.app.ts' }).appDef).toBe(
      'src/domain/acme.app.ts',
    );
    expect(genRefusal({ appDef: 'src/{m}.app.ts' })).toBe(
      `${PREFIX}gen.appDef — путь файла без {m}`,
    );
    expect(genRefusal({ appDef: 1 })).toBe(
      `${PREFIX}gen.appDef — путь файла без {m}`,
    );
  });

  test('gen.packageScripts: объект «имя → непустая команда»', () => {
    const scripts = { test: 'bun test', check: 'bun run check:w {m}' };
    expect(gen({ packageScripts: scripts }).packageScripts).toEqual(scripts);
    const refusal = `${PREFIX}gen.packageScripts — объект «имя скрипта → команда»`;
    expect(genRefusal({ packageScripts: ['bun test'] })).toBe(refusal);
    expect(genRefusal({ packageScripts: 'bun test' })).toBe(refusal);
    expect(genRefusal({ packageScripts: null })).toBe(refusal);
    expect(genRefusal({ packageScripts: { test: 1 } })).toBe(
      `${PREFIX}gen.packageScripts.test — непустая строка команды`,
    );
    expect(genRefusal({ packageScripts: { test: '' } })).toBe(
      `${PREFIX}gen.packageScripts.test — непустая строка команды`,
    );
    expect(genRefusal({ packageScripts: { '': 'bun test' } })).toBe(
      `${PREFIX}gen.packageScripts — пустое имя скрипта`,
    );
    expect(gen({ packageScripts: {} }).packageScripts).toEqual({});
  });
});

describe('parse: docs', () => {
  const docsRefusal = (json: unknown) => refusal({ docs: json });

  test('полная форма — как есть', () => {
    const docs = {
      entries: ['llms.txt', 'docs/start.md'],
      exempt: [
        {
          path: 'docs/graph-format.md',
          reason: 'один формат документа: разрез рвёт описание полей',
        },
        { path: 'docs/wide/', reason: 'каталог формата' },
      ],
      generated: ['docs/state/', 'docs/state.md'],
      limits: { entry: 40, index: 70, leaf: 200, caption: 100 },
    };
    expect(ProjectConfig.parse({ docs }).docs).toEqual(docs);
  });

  test('пустой объект и частичные поля — как есть', () => {
    expect(ProjectConfig.parse({ docs: {} }).docs).toEqual({});
    expect(
      ProjectConfig.parse({ docs: { limits: { leaf: 200 } } }).docs,
    ).toEqual({
      limits: { leaf: 200 },
    });
    expect(
      ProjectConfig.parse({ docs: { exempt: [], generated: [] } }).docs,
    ).toEqual({
      exempt: [],
      generated: [],
    });
  });

  test('секция читается из файла вместе с прочими', async () => {
    put(
      '.dmg/config.json',
      JSON.stringify({
        providers: ['acme-ui'],
        docs: { entries: ['START.md'] },
      }),
    );
    const config = await ProjectConfig.read(root);
    expect(config?.docs).toEqual({ entries: ['START.md'] });
    expect(config?.providers).toEqual(['acme-ui']);
  });

  test.each([
    ['не объект', 'docs', 'docs'],
    ['массив', ['llms.txt'], 'docs'],
    ['null', null, 'docs'],
  ])('docs — %s: отказ с полем', (_name, json, field) => {
    expect(docsRefusal(json)).toStartWith(`${PREFIX}${field}`);
  });

  test('неизвестное поле: docs, docs.limits, элемент docs.exempt', () => {
    expect(docsRefusal({ extra: 1 })).toBe(
      `${PREFIX}неизвестное поле «docs.extra»`,
    );
    expect(docsRefusal({ limits: { extra: 1 } })).toBe(
      `${PREFIX}неизвестное поле «docs.limits.extra»`,
    );
    expect(
      docsRefusal({ exempt: [{ path: 'a.md', reason: 'r', extra: 1 }] }),
    ).toBe(`${PREFIX}неизвестное поле «docs.exempt[0].extra»`);
  });

  test.each([
    ['не массив', 'llms.txt'],
    ['пустой массив', []],
    ['пустая строка', ['llms.txt', '']],
    ['не строка', [1]],
  ])('entries: %s — отказ с полем', (_name, entries) => {
    const message = docsRefusal({ entries });
    expect(message).toStartWith(`${PREFIX}docs.entries`);
    expect(message).not.toContain('DOC-05');
  });

  test.each([
    ['generated не массив', { generated: 'docs/state/' }, 'docs.generated'],
    ['generated: пустая строка', { generated: [''] }, 'docs.generated'],
    [
      'generated: не строка',
      { generated: ['docs/state/', 2] },
      'docs.generated',
    ],
    [
      'exempt не массив',
      { exempt: { path: 'a.md', reason: 'r' } },
      'docs.exempt',
    ],
    ['limits не объект', { limits: 5 }, 'docs.limits'],
    ['элемент exempt не объект', { exempt: ['a.md'] }, 'docs.exempt[0]'],
    [
      'у элемента exempt нет path',
      { exempt: [{ reason: 'r' }] },
      'docs.exempt[0].path',
    ],
    [
      'path не строка',
      { exempt: [{ path: 1, reason: 'r' }] },
      'docs.exempt[0].path',
    ],
    [
      'path пустой',
      { exempt: [{ path: '', reason: 'r' }] },
      'docs.exempt[0].path',
    ],
  ])('форма: %s — отказ с полем, без ID правила', (_name, docs, field) => {
    const message = docsRefusal(docs);
    expect(message).toStartWith(`${PREFIX}${field}`);
    expect(message).not.toContain('DOC-05');
  });

  test.each([
    ['нет reason', { path: 'a.md' }],
    ['пустой reason', { path: 'a.md', reason: '' }],
    ['reason из пробелов', { path: 'a.md', reason: '  \t\n ' }],
    ['reason не строка', { path: 'a.md', reason: 3 }],
  ])('exempt: %s — отказ (DOC-05)', (_name, item) => {
    const message = docsRefusal({ exempt: [item] });
    expect(message).toStartWith(`${PREFIX}docs.exempt[0].reason`);
    expect(message).toContain('(DOC-05)');
  });

  test('отказ называет индекс элемента exempt', () => {
    const message = docsRefusal({
      exempt: [{ path: 'a.md', reason: 'r' }, { path: 'b.md' }],
    });
    expect(message).toStartWith(`${PREFIX}docs.exempt[1].reason`);
  });

  test.each([
    ['нуль', 0],
    ['отрицательное', -1],
    ['дробное', 1.5],
    ['строка', '5'],
    ['null', null],
    ['логическое', true],
  ])('limits.*: %s — не целое больше нуля', (_name, value) => {
    for (const key of ['entry', 'index', 'leaf', 'caption']) {
      const message = docsRefusal({ limits: { [key]: value } });
      expect(message).toStartWith(`${PREFIX}docs.limits.${key}`);
      expect(message).not.toContain('DOC-05');
    }
  });

  test('limits.*: единица — допустима', () => {
    const limits = { entry: 1, index: 1, leaf: 1, caption: 1 };
    expect(ProjectConfig.parse({ docs: { limits } }).docs?.limits).toEqual(
      limits,
    );
  });

  test.each([
    ['абсолютный', '/etc/llms.txt'],
    ['выход за корень', '../llms.txt'],
    ['выход за корень в середине', 'docs/../../llms.txt'],
  ])('entries, generated: путь %s — отказ с полем', (_name, path) => {
    const entries = docsRefusal({ entries: ['llms.txt', path] });
    expect(entries).toStartWith(`${PREFIX}docs.entries[1]`);
    const generated = docsRefusal({ generated: [path] });
    expect(generated).toStartWith(`${PREFIX}docs.generated[0]`);
  });

  test.each([
    ['абсолютный', '/etc/passwd'],
    ['выход за корень', '../docs/a.md'],
    ['выход за корень в середине', 'docs/../../a.md'],
  ])('exempt.path: %s — отказ (DOC-05)', (_name, path) => {
    const message = docsRefusal({ exempt: [{ path, reason: 'причина' }] });
    expect(message).toStartWith(`${PREFIX}docs.exempt[0].path`);
    expect(message).toContain('(DOC-05)');
  });

  test.each([
    ['с «./»', './llms.txt'],
    ['с «./» в середине', 'docs/./a.md'],
    ['с «..» внутри корня', 'docs/x/../a.md'],
    ['с двойным «/»', 'docs//a.md'],
  ])('путь %s — не в нормальной форме: отказ с полем', (_name, path) => {
    const entries = docsRefusal({ entries: ['llms.txt', path] });
    expect(entries).toStartWith(`${PREFIX}docs.entries[1]`);
    expect(entries).not.toContain('DOC-05');
    const generated = docsRefusal({ generated: [path] });
    expect(generated).toStartWith(`${PREFIX}docs.generated[0]`);
    expect(generated).not.toContain('DOC-05');
    const exempt = docsRefusal({ exempt: [{ path, reason: 'причина' }] });
    expect(exempt).toStartWith(`${PREFIX}docs.exempt[0].path`);
    expect(exempt).toContain('(DOC-05)');
  });

  test('каталог с «/» на конце — нормальная форма', () => {
    const docs = {
      generated: ['docs/state/'],
      exempt: [{ path: 'docs/wide/', reason: 'причина' }],
    };
    expect(ProjectConfig.parse({ docs }).docs).toEqual(docs);
  });

  test('повтор в entries — отказ с полем и путём', () => {
    const message = docsRefusal({ entries: ['llms.txt', 'a.md', 'llms.txt'] });
    expect(message).toStartWith(`${PREFIX}docs.entries[2]`);
    expect(message).toContain('llms.txt');
  });
});

describe('parse: graph', () => {
  const graphRefusal = (json: unknown) => refusal({ graph: json });

  test('форма {app} — как есть', () => {
    const graph = { app: 'scripts/x.graph.ts' };
    expect(ProjectConfig.parse({ graph }).graph).toEqual(graph);
  });

  test('секция читается из файла вместе с прочими', async () => {
    put(
      '.dmg/config.json',
      JSON.stringify({
        providers: ['acme-ui'],
        graph: { app: 'scripts/x.graph.ts' },
      }),
    );
    const config = await ProjectConfig.read(root);
    expect(config?.graph).toEqual({ app: 'scripts/x.graph.ts' });
    expect(config?.providers).toEqual(['acme-ui']);
  });

  test('отказы по таблице — тексты отказов', () => {
    const rows: [string, unknown, string][] = [
      ['не объект', 1, 'graph — объект'],
      ['массив', ['a.ts'], 'graph — объект'],
      ['null', null, 'graph — объект'],
      ['пустая секция', {}, 'graph.app — непустой путь файла приложения'],
      ['app пуст', { app: '' }, 'graph.app — непустой путь файла приложения'],
      ['app — число', { app: 1 }, 'graph.app — непустой путь файла приложения'],
      [
        'каталог на конце',
        { app: 'dir/' },
        'graph.app — файл, не каталог (убери «/» в конце)',
      ],
      [
        'абсолютный путь',
        { app: '/abs/x.ts' },
        'graph.app — путь внутри проекта, от его корня',
      ],
      [
        'выход за корень',
        { app: '../x.ts' },
        'graph.app — путь внутри проекта, от его корня',
      ],
      [
        'путь с ./',
        { app: './x.ts' },
        'graph.app — путь в нормальной форме: x.ts',
      ],
      [
        'двойной слеш',
        { app: 'a//b.ts' },
        'graph.app — путь в нормальной форме: a/b.ts',
      ],
      [
        'неизвестное поле',
        { app: 'x.ts', out: 'g.json' },
        'неизвестное поле «graph.out»',
      ],
    ];
    const actual = rows.map(([name, json]) => [name, graphRefusal(json)]);
    expect(actual).toEqual(
      rows.map(([name, , text]) => [name, `${PREFIX}${text}`]),
    );
  });
});

describe('parse: call', () => {
  const callRefusal = (json: unknown) => refusal({ call: json });

  test('форма {app, live} — как есть', () => {
    const call = {
      app: 'src/runners/cli/call-app.ts',
      live: ['data', '/srv/app/data'],
    };
    expect(ProjectConfig.parse({ call }).call).toEqual(call);
    expect(ProjectConfig.parse({}).call).toBeUndefined();
  });

  test('секция читается из файла вместе с прочими', async () => {
    put(
      '.dmg/config.json',
      JSON.stringify({
        graph: { app: 'scripts/x.graph.ts' },
        call: { app: 'scripts/call-app.ts', live: ['data'] },
      }),
    );
    const config = await ProjectConfig.read(root);
    expect(config?.call).toEqual({
      app: 'scripts/call-app.ts',
      live: ['data'],
    });
    expect(config?.graph).toEqual({ app: 'scripts/x.graph.ts' });
  });

  test('отказы по таблице — тексты отказов', () => {
    const rows: [string, unknown, string][] = [
      ['не объект', 'x.ts', 'call — объект'],
      [
        'пустая секция',
        {},
        'call.app — непустой путь файла фабрики приложения',
      ],
      [
        'app пуст',
        { app: '' },
        'call.app — непустой путь файла фабрики приложения',
      ],
      [
        'app каталог',
        { app: 'dir/' },
        'call.app — файл, не каталог (убери «/» в конце)',
      ],
      [
        'app абсолютный',
        { app: '/abs/x.ts' },
        'call.app — путь внутри проекта, от его корня',
      ],
      [
        'app с ..',
        { app: 'a/../b.ts' },
        'call.app — путь в нормальной форме: b.ts',
      ],
      [
        'live не массив',
        { app: 'x.ts', live: 'data' },
        'call.live — непустой массив каталогов живых данных',
      ],
      [
        'нет live',
        { app: 'x.ts' },
        'call.live — непустой массив каталогов живых данных',
      ],
      [
        'live пуст',
        { app: 'x.ts', live: [] },
        'call.live — непустой массив каталогов живых данных',
      ],
      [
        'live с «/» в конце',
        { app: 'x.ts', live: ['data/'] },
        'call.live[0] — путь от корня проекта или абсолютный, в нормальной форме, без «/» в конце',
      ],
      [
        'live пустая строка',
        { app: 'x.ts', live: [''] },
        'call.live[0] — непустой путь каталога',
      ],
      [
        'live не строка',
        { app: 'x.ts', live: [1] },
        'call.live[0] — непустой путь каталога',
      ],
      [
        'live за корень',
        { app: 'x.ts', live: ['../data'] },
        'call.live[0] — путь от корня проекта или абсолютный, в нормальной форме, без «/» в конце',
      ],
      [
        'live с ./',
        { app: 'x.ts', live: ['./data'] },
        'call.live[0] — путь от корня проекта или абсолютный, в нормальной форме, без «/» в конце',
      ],
      [
        'live абсолютный не нормальный',
        { app: 'x.ts', live: ['/srv//data'] },
        'call.live[0] — путь от корня проекта или абсолютный, в нормальной форме, без «/» в конце',
      ],
      [
        'live повтор',
        { app: 'x.ts', live: ['data', '/srv', 'data'] },
        'call.live[2] — повтор «data»',
      ],
      [
        'неизвестное поле',
        { app: 'x.ts', dataDir: 'data' },
        'неизвестное поле «call.dataDir»',
      ],
    ];
    const actual = rows.map(([name, json]) => [name, callRefusal(json)]);
    expect(actual).toEqual(
      rows.map(([name, , text]) => [name, `${PREFIX}${text}`]),
    );
  });
});

describe('parse: launch', () => {
  const launchRefusal = (json: unknown) => refusal({ launch: json });

  test('форма { own: [{ sheet, path }] } — как есть; пустая секция — без объявлений', () => {
    const launch = {
      own: [
        { sheet: 'values', path: 'docs/product/about/product.md' },
        { sheet: 'commands', path: 'docs/guides/ops/commands.md' },
      ],
    };
    expect(ProjectConfig.parse({ launch }).launch).toEqual(launch);
    expect(ProjectConfig.parse({ launch: {} }).launch).toEqual({ own: [] });
    expect(ProjectConfig.parse({}).launch).toBe(undefined);
  });

  test('метки частей done — как есть, в порядке записи; нет — поля нет', () => {
    expect(
      ProjectConfig.parse({ launch: { done: ['product', 'project'] } }).launch,
    ).toEqual({ own: [], done: ['product', 'project'] });
    expect(ProjectConfig.parse({ launch: { done: [] } }).launch).toEqual({
      own: [],
      done: [],
    });
  });

  test('отказы по таблице — тексты отказов', () => {
    const own = (item: unknown) => ({ own: [item] });
    const rows: [string, unknown, string][] = [
      ['не объект', ['values'], 'launch — объект'],
      [
        'неизвестный ключ секции',
        { sheets: [] },
        'неизвестное поле «launch.sheets»',
      ],
      [
        'own не массив',
        { own: {} },
        'launch.own — массив объявлений { sheet, path }',
      ],
      [
        'неизвестный ключ объявления',
        own({ sheet: 'values', path: 'a.md', reason: 'r' }),
        'неизвестное поле «launch.own[0].reason»',
      ],
      [
        'sheet не строка',
        own({ sheet: 1, path: 'a.md' }),
        'launch.own[0].sheet — непустое имя листа',
      ],
      [
        'sheet пустой',
        own({ sheet: '', path: 'a.md' }),
        'launch.own[0].sheet — непустое имя листа',
      ],
      [
        'path не строка',
        own({ sheet: 'values' }),
        'launch.own[0].path — путь файла листа',
      ],
      [
        'path пустой',
        own({ sheet: 'values', path: '' }),
        'launch.own[0].path — путь файла листа',
      ],
      [
        'повтор sheet',
        {
          own: [
            { sheet: 'values', path: 'a.md' },
            { sheet: 'values', path: 'b.md' },
          ],
        },
        'launch.own[1].sheet — повтор «values»',
      ],
      [
        'done не массив',
        { done: 'project' },
        'launch.done — массив частей: project, product',
      ],
      [
        'done — не часть',
        { done: ['project', 'docs'] },
        'launch.done[1] — часть project или product',
      ],
      [
        'done — повтор',
        { done: ['product', 'product'] },
        'launch.done[1] — повтор «product»',
      ],
      [
        'путь с ./',
        own({ sheet: 'values', path: './a.md' }),
        'launch.own[0].path — путь в нормальной форме: a.md',
      ],
      [
        'выход за корень',
        own({ sheet: 'values', path: '../a.md' }),
        'launch.own[0].path — путь внутри проекта, от его корня',
      ],
    ];
    const actual = rows.map(([name, json]) => [name, launchRefusal(json)]);
    expect(actual).toEqual(
      rows.map(([name, , text]) => [name, `${PREFIX}${text}`]),
    );
  });
});

describe('parse: снятые секции доставки (D-129)', () => {
  const HINT = 'шаги подъёма — D-129 в node_modules/dmg-core/docs/decisions.md';

  test('одна секция — единственное число', () => {
    expect(refusal({ roles: { names: ['alpha'] } })).toBe(
      `${PREFIX}секция roles снята (D-129) — удали её; ${HINT}`,
    );
  });

  test('три секции сразу — одно сообщение, порядок skills, roles, instructions', () => {
    expect(
      refusal({
        instructions: 'AGENTS.md',
        roles: {},
        skills: { names: [] },
        gen: MONOREPO,
      }),
    ).toBe(
      `${PREFIX}секции skills, roles, instructions сняты (D-129) — удали их; ${HINT}`,
    );
  });

  test('instructions: null — тоже отказ', () => {
    expect(refusal({ instructions: null })).toBe(
      `${PREFIX}секция instructions снята (D-129) — удали её; ${HINT}`,
    );
  });

  test('отказ раньше «неизвестного поля»: опечатка и roles — сообщение о снятых секциях', () => {
    expect(refusal({ extra: 1, roles: { names: [] } })).toBe(
      `${PREFIX}секция roles снята (D-129) — удали её; ${HINT}`,
    );
  });

  test('read: секция в файле — тот же отказ', async () => {
    put('.dmg/config.json', JSON.stringify({ skills: { names: [] } }));
    const error = await ProjectConfig.read(root).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProjectConfigError);
    expect((error as Error).message).toBe(
      `${PREFIX}секция skills снята (D-129) — удали её; ${HINT}`,
    );
  });
});
