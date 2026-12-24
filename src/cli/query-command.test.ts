import { describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';
import { CodePaths } from '../graph/docs/code-paths';
import { defaultLayout, TODO_CODE } from '../graph/docs/docs.test-kit';
import { NodeCodeResolver } from '../graph/docs/node-code-resolver';
import { AppGraph } from '../graph/domain/app-graph';
import { GraphQuery } from '../graph/query/graph-query';
import { nodeOf } from '../graph/query/query.fixture';
import { QueryText } from '../graph/query/query-text';
import ExampleGraph from '../testing/example/example.graph';
import { put } from './cli.test-kit';
import type { DocsResult } from './docs-command.types';
import { QueryCommand } from './query-command';
import type { QueryName } from './query-command.types';

const EXAMPLE = join(import.meta.dir, '../testing/example/example.graph.ts');
const VALIBOT = join(import.meta.dir, '../../node_modules/valibot');
const EXAMPLE_APP = join(
  import.meta.dir,
  '../testing/example/platform/domain/example.app.ts',
);
const CREATE_TASK = 'example/todo/createTask';
const CONFIG = '.dmg/config.json';

const project = useTempDir('dmg-core-query-command-');

const run = (name: QueryName, ...argv: string[]): Promise<DocsResult> =>
  new QueryCommand(project().path, name).run(argv);

const printed = (result: DocsResult) => (result.out ?? []).join('\n');
const errors = (result: DocsResult) => result.messages.join('\n');

/** Файл-вход: учебный домен и поставщик `ext`; `body` наполняет `nodes` и `edges`. */
function writeEntry(name: string, body: string): string {
  const file = join(project().path, name);
  writeFileSync(
    file,
    `import { ExampleAppDef } from '${EXAMPLE_APP}';
export default {
  def: ExampleAppDef,
  providers: [
    {
      name: 'ext',
      version: '1',
      kinds: () => ({
        nodes: [
          { kind: 'area', label: 'Область', description: 'd' },
          { kind: 'unit', label: 'Единица', description: 'd' },
        ],
        edges: [
          { kind: 'ask', label: 'Обращается', description: 'd', impact: 'calls' },
        ],
      }),
      contribute: () => {
        const nodes = [];
        const edges = [];
        ${body}
        return { nodes, edges };
      },
    },
  ],
};
`,
  );
  return file;
}

const NODE = (id: string, kind = 'unit') =>
  `nodes.push({ kind: '${kind}', id: '${id}', label: '${id}', description: 'd' });`;

/** Область `only` и в ней один узел: частью состава различаются два входа. */
const ONLY = (name: string) =>
  `${NODE('only', 'area')}\n        ${NODE(`only/${name}`)}`;

/** Запросы к графу учебного приложения с теми же путями, что у команды без файлов кода. */
async function expected() {
  const app = new AppGraph(ExampleGraph);
  const graph = app.build();
  const query = new GraphQuery(
    graph,
    NodeCodeResolver.of(app.providers(), CodePaths.of(defaultLayout(), [])),
  );
  return { query, node: nodeOf(graph, CREATE_TASK) };
}

describe('QueryCommand: успех — код 0', () => {
  test('полный id и хвост дают один и тот же текст; messages пуст, граница в конце', async () => {
    const full = await run('show', CREATE_TASK, EXAMPLE);
    const tail = await run('show', 'createTask', EXAMPLE);
    expect(full.ok).toBe(true);
    expect(full.usage).toBeUndefined();
    expect(full.messages).toEqual([]);
    expect(printed(full)).toStartWith(
      `Узел ${CREATE_TASK} — UC «Создать задачу»`,
    );
    expect(printed(full)).toEndWith(QueryText.BOUNDARY);
    expect(printed(tail)).toBe(printed(full));
  });

  test('два прогона — одинаковые stdout, текст и --json', async () => {
    for (const flags of [[], ['--json']]) {
      const first = await run('impact', CREATE_TASK, EXAMPLE, ...flags);
      const second = await run('impact', CREATE_TASK, EXAMPLE, ...flags);
      expect(printed(second)).toBe(printed(first));
    }
  });

  test('порядок флагов свободный: --json до id', async () => {
    const before = await run('show', '--json', CREATE_TASK, EXAMPLE);
    const after = await run('show', CREATE_TASK, EXAMPLE, '--json');
    expect(printed(before)).toBe(printed(after));
  });
});

describe('QueryCommand: отказы по существу — код 1', () => {
  test('неизвестный id: ближайшие в messages, stdout пуст', async () => {
    const result = await run('show', 'createTsk', EXAMPLE);
    expect(result.ok).toBe(false);
    expect(result.usage).toBeUndefined();
    expect(result.out ?? []).toEqual([]);
    const lines = errors(result).split('\n');
    expect(lines[0]).toBe('show: нет узла «createTsk»; ближайшие:');
    expect(lines).toContain('  example/todo/createTask — UC «Создать задачу»');
  });

  test('неоднозначный id: 10 кандидатов и «… ещё 6», число узлов в заголовке', async () => {
    const entry = writeEntry(
      'entry.ts',
      `${NODE('hub', 'area')}
        for (let i = 1; i <= 16; i++) {
          const n = 'hub/n' + String(i).padStart(2, '0');
          nodes.push({ kind: 'area', id: n, label: n, description: 'd' });
          nodes.push({ kind: 'unit', id: n + '/next', label: n + '/next', description: 'd' });
        }`,
    );
    const result = await run('who-calls', 'next', entry);
    expect(result.ok).toBe(false);
    expect(result.out ?? []).toEqual([]);
    const lines = errors(result).split('\n');
    expect(lines[0]).toBe(
      'who-calls: «next» неоднозначен — 16 узлов; укажи больше сегментов id или полный id:',
    );
    expect(lines).toHaveLength(12);
    expect(lines[1]).toBe('  hub/n01/next — Единица «hub/n01/next»');
    expect(lines[11]).toBe('  … ещё 6');
  });

  test('снятая секция roles в конфиге — отказ D-129 с префиксом команды, без стека', async () => {
    await put(project().path, { [CONFIG]: JSON.stringify({ roles: {} }) });
    for (const name of ['show', 'who-calls'] as const) {
      const result = await run(name, CREATE_TASK, EXAMPLE);
      expect(result.ok).toBe(false);
      expect(result.usage).toBeUndefined();
      expect(errors(result)).toBe(
        `${name}: .dmg/config.json: секция roles снята (D-129) — удали её; шаги подъёма — D-129 в node_modules/dmg-core/docs/decisions.md`,
      );
    }
  });

  test('сбои загрузки: нет файла, битый конфиг, GraphError, DocsGenError — префикс команды, без стека', async () => {
    await put(project().path, {
      [CONFIG]: JSON.stringify({ graph: { app: 'x.ts', out: 'g.json' } }),
    });
    const config = await run('show', CREATE_TASK, EXAMPLE);
    expect(config.ok).toBe(false);
    expect(config.usage).toBeUndefined();
    expect(errors(config)).toBe(
      'show: .dmg/config.json: неизвестное поле «graph.out»',
    );
    await put(project().path, { [CONFIG]: '{}' });
    const missing = await run('show', CREATE_TASK, 'нет-такого.ts');
    expect(missing.ok).toBe(false);
    expect(missing.usage).toBeUndefined();
    expect(errors(missing)).toStartWith('show: нет файла ');
    expect(errors(missing)).toContain('нет-такого.ts');
    const conflict = join(project().path, 'conflict.ts');
    writeFileSync(
      conflict,
      `import * as v from '${VALIBOT}';
import { ExampleAppDef } from '${EXAMPLE_APP}';
export default {
  def: ExampleAppDef,
  providers: [{
    name: 'ext',
    version: '1',
    kinds: () => ({
      nodes: [{ kind: 'module', label: 'M', description: 'd', props: v.strictObject({}) }],
      edges: [],
    }),
    contribute: () => ({ nodes: [], edges: [] }),
  }],
};
`,
    );
    const graphError = await run('impact', CREATE_TASK, conflict);
    expect(graphError.ok).toBe(false);
    expect(graphError.usage).toBeUndefined();
    expect(errors(graphError)).toStartWith('impact: ');
    expect(errors(graphError)).toContain(
      'Вид узла «module» уже зарегистрирован',
    );
    const badDocs = join(project().path, 'bad-docs.ts');
    writeFileSync(
      badDocs,
      `import { ExampleAppDef } from '${EXAMPLE_APP}';
export default {
  def: ExampleAppDef,
  providers: [{
    name: 'ext',
    version: '1',
    kinds: () => ({ nodes: [], edges: [] }),
    contribute: () => ({ nodes: [], edges: [] }),
    docs: () => 'не массив',
  }],
};
`,
    );
    const docsError = await run('who-calls', CREATE_TASK, badDocs);
    expect(docsError.ok).toBe(false);
    expect(docsError.usage).toBeUndefined();
    expect(errors(docsError)).toBe(
      'who-calls: docs() поставщика «ext»: вернул не массив объявлений',
    );
    for (const result of [config, missing, graphError, docsError]) {
      expect(errors(result)).not.toMatch(/^\s+at /m);
      expect(result.out ?? []).toEqual([]);
    }
  });

  test('--json на отказе: тот же текст в messages, JSON не печатается', async () => {
    const text = await run('show', 'createRevew', EXAMPLE);
    const json = await run('show', 'createRevew', EXAMPLE, '--json');
    expect(json.ok).toBe(false);
    expect(json.out ?? []).toEqual([]);
    expect(errors(json)).toBe(errors(text));
  });
});

describe('QueryCommand: ошибки ввода — usage (код 2)', () => {
  test('нет id, плохой id, флаг, лишний аргумент, повтор --json, нет файла приложения', async () => {
    const cases: [string[], string][] = [
      [[], 'не указан id'],
      [['a b', EXAMPLE], 'не по правилу сегмента id'],
      [['a//b', EXAMPLE], 'пустой сегмент id'],
      [[CREATE_TASK, EXAMPLE, '--color'], '--color'],
      [[CREATE_TASK, EXAMPLE, 'ещё.ts'], 'ещё.ts'],
      [[CREATE_TASK, EXAMPLE, '--json', '--json'], '--json'],
      [[CREATE_TASK], 'graph.app'],
    ];
    for (const [argv, fragment] of cases) {
      const result = await run('show', ...argv);
      expect(result.ok).toBe(false);
      expect(result.usage).toBe(true);
      expect(errors(result)).toStartWith('show: ');
      expect(errors(result)).toContain(fragment);
      expect(result.out ?? []).toEqual([]);
    }
  });
});

describe('QueryCommand: граф собирается на лету, файл приложения', () => {
  test('мусорный .dmg/graph.json не читается', async () => {
    await put(project().path, { '.dmg/graph.json': 'не json {' });
    const result = await run('show', CREATE_TASK, EXAMPLE);
    expect(result.ok).toBe(true);
  });

  test('два файла с разным составом дают разный ответ', async () => {
    const one = writeEntry('one.ts', ONLY('one'));
    const two = writeEntry('two.ts', ONLY('two'));
    expect((await run('show', 'only/one', one)).ok).toBe(true);
    expect((await run('show', 'only/one', two)).ok).toBe(false);
    expect((await run('show', 'only/two', two)).ok).toBe(true);
  });

  test('graph.app из конфига без аргумента; аргумент перекрывает конфиг', async () => {
    await put(project().path, {
      [CONFIG]: JSON.stringify({ graph: { app: 'нет-такого.ts' } }),
    });
    const entry = writeEntry('entry.ts', ONLY('one'));
    const broken = await run('show', 'only/one');
    expect(broken.ok).toBe(false);
    expect(errors(broken)).toContain('нет-такого.ts');
    const byArgument = await run('show', 'only/one', entry);
    expect(byArgument.ok).toBe(true);
    await put(project().path, {
      [CONFIG]: JSON.stringify({ graph: { app: 'entry.ts' } }),
    });
    const byConfig = await run('show', 'only/one');
    expect(printed(byConfig)).toBe(printed(byArgument));
  });
});

describe('QueryCommand: --json', () => {
  test('все три команды: одна строка, равна результату GraphQuery, без границы', async () => {
    const { query, node } = await expected();
    const results = {
      show: query.show(node),
      'who-calls': query.whoCalls(node),
      impact: query.impact(node),
    };
    for (const name of QueryCommand.NAMES) {
      const result = await run(name, CREATE_TASK, EXAMPLE, '--json');
      expect(result.ok).toBe(true);
      expect(result.out).toHaveLength(1);
      const line = printed(result);
      expect(line).not.toContain('\n');
      expect(line).not.toContain('Карта графа');
      expect(JSON.parse(line)).toEqual(
        JSON.parse(JSON.stringify(results[name])),
      );
    }
  });
});

describe('QueryCommand: предел строк', () => {
  test('show режет группу до 20 в тексте, --json — без предела; impact печатает все', async () => {
    const entry = writeEntry(
      'big.ts',
      `${NODE('big', 'area')}
        ${NODE('big/target')}
        for (let i = 1; i <= 22; i++) {
          const id = 'big/u' + String(i).padStart(2, '0');
          nodes.push({ kind: 'unit', id, label: id, description: 'd' });
          edges.push({ kind: 'ask', from: id, to: 'big/target' });
        }`,
    );
    const rows = (result: DocsResult) =>
      printed(result)
        .split('\n')
        .filter((line) => line.startsWith('  big/u'));
    const show = await run('show', 'big/target', entry);
    expect(rows(show)).toHaveLength(20);
    expect(printed(show)).toContain('Обращается (ask) — 22, показано 20');
    expect(printed(show)).toContain('  … ещё 2 (полный список — флаг --json)');
    const json = await run('show', 'big/target', entry, '--json');
    const [group] = JSON.parse(printed(json)).incoming;
    expect(group.hidden).toBe(0);
    expect(group.ends).toHaveLength(22);
    const impact = await run('impact', 'big/target', entry);
    expect(rows(impact)).toHaveLength(22);
    expect(printed(impact)).not.toContain('… ещё');
  });
});

describe('QueryCommand: пути к коду из раскладки проекта', () => {
  const files = (map: (path: string) => string) =>
    Object.fromEntries(
      Object.values(TODO_CODE).map((path) => [map(path), 'export {};\n']),
    );

  test('без конфига — раскладка по умолчанию: пути у UC, у события строки без «Код:»', async () => {
    await put(
      project().path,
      files((path) => path),
    );
    const result = await run('show', CREATE_TASK, EXAMPLE);
    const lines = printed(result).split('\n');
    expect(lines[1]).toBe(`Код: ${TODO_CODE.ucDomain}, ${TODO_CODE.ucBackend}`);
    expect(lines).toContain(
      '  example/todo/task/created — Событие «Задача создана»',
    );
  });

  test('без файлов кода — у UC «Код: не найден» с причинами', async () => {
    const result = await run('show', CREATE_TASK, EXAMPLE);
    expect(printed(result).split('\n')[1]).toStartWith('Код: не найден — нет ');
  });

  test('gen.domain и gen.backend из конфига — пути в нестандартной раскладке', async () => {
    await put(project().path, {
      [CONFIG]: JSON.stringify({
        gen: { domain: 'lib/dom/{m}', backend: 'lib/back/{m}' },
      }),
      ...files((path) =>
        path
          .replace('src/platform/domain/', 'lib/dom/')
          .replace('src/backend/', 'lib/back/'),
      ),
    });
    const result = await run('show', CREATE_TASK, EXAMPLE);
    expect(printed(result).split('\n')[1]).toBe(
      'Код: lib/dom/todo/task/uc/create-task.uc.ts, lib/back/todo/task/uc/create-task.uc.ts',
    );
  });
});
