import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { ExampleAppDef } from '../../testing/example/platform/domain/example.app';
import {
  appOf,
  BUILDABLE,
  brokenProcess,
  stage,
} from '../domain/process.fixture';
import type { GraphProvider } from '../graph-provider';
import { CodePaths } from './code-paths';
import { blockOf, defaultLayout, page, render, rowWith } from './docs.test-kit';
import { StateDocs } from './state-docs';

const PAGE = 'example/task-path/index.md';

const FLOW = `## Ход

Исходы: **Задача в архиве**

1. [Записывает задачу](index.md#written) — Владелец задачи
   - делает сам → Задача в работе
   - поручает другому → Договаривается с исполнителем
2. [Договаривается с исполнителем](index.md#agreed) — Владелец задачи, Исполнитель · вне программы
   - согласен → Назначает исполнителя
   - отказался → Задача в работе
3. [Назначает исполнителя](index.md#assigned) — Владелец задачи
   - назначена → Задача в работе
   - выбрал другого → Назначает исполнителя
4. [Задача в работе](index.md#work) — Владелец задачи, Исполнитель
   - выполнена → Программа убирает в архив
   - вложен [Исполнитель ушёл](../task-release/index.md): Задача вернулась владельцу → этап продолжается; Владелец ушёл → **Задача в архиве**
5. [Программа убирает в архив](index.md#cleanup) — Программа
   - убрана → **Задача в архиве**`;

/** Раздел «Ход» страницы процесса `probe`: до следующего `## `. */
const flowOf = (def: ReturnType<typeof appOf>, name = 'probe'): string => {
  const text = page(render({ def }), `example/${name}/index.md`);
  const rest = text.slice(text.indexOf('## Ход'));
  const end = rest.indexOf('\n## ', 1);
  return (end < 0 ? rest : rest.slice(0, end)).trim();
};

const lineOf = (flow: string, start: string): string | undefined =>
  flow.split('\n').find((line) => line.trim().startsWith(start));

describe('StateDocs: вход с процессами', () => {
  const intro = `${StateDocs.BOUNDARY}\n\n${StateDocs.PROCESS_FIRST}\n\n`;

  test('строка о процессе во вступлении, «Процесс» — первая таблица приложения', () => {
    const index = page(render({ def: ExampleAppDef }), 'index.md');
    expect(index).toContain(intro);
    const tables = index.split('\n').filter((line) => /^### /.test(line));
    expect(tables).toEqual([
      '### Состав',
      '### Процесс',
      '### Модуль',
      '### Каталоги',
    ]);
  });

  test('без процессов — вход прежний: за границей сразу приложение', () => {
    const index = page(render({ def: appOf([]) }), 'index.md');
    expect(index).toContain(
      `${StateDocs.BOUNDARY}\n\n<a id="example"></a>\n## Приложение\n`,
    );
    expect(index).not.toContain('Процесс');
  });
});

describe('StateDocs: страница процесса', () => {
  test('«Ход» учебного пути — дословно; «Свойства» пусты, операции — в «Связях»', () => {
    const text = page(render({ def: ExampleAppDef }), PAGE);
    const start = text.indexOf('## Ход');
    expect(text.slice(start, text.indexOf('\n## ', start + 1)).trim()).toBe(
      FLOW,
    );
    expect(blockOf(text, '# Путь задачи')).not.toContain('`outcomes`');
    expect(text).not.toContain('## Свойства');
    const row = rowWith(text, 'example/task-path/work');
    expect(row).not.toContain('operations');
    expect(row).not.toContain('who');
    expect(row).toContain('Выполняет');
    expect(rowWith(text, 'example/task-path/agreed')).not.toContain('outside');
    expect(text).toContain('\n## Ход\n');
    expect(
      page(render({ def: ExampleAppDef }), 'example/task-release/index.md'),
    ).toContain(
      '\nИсходы: **Задача вернулась владельцу**, **Владелец ушёл**\n',
    );
  });

  test('таблица страниц: свойства из `owns` не печатаются', () => {
    const index = page(render({ def: ExampleAppDef }), 'index.md');
    const row = rowWith(index, 'task-path/index.md');
    expect(row).not.toContain('stages');
  });

  test('таблица страниц: вид `process` чужого поставщика пишет и `owns`', () => {
    const own = { label: 'Своё', description: 'Проба.' };
    const foreign: GraphProvider = {
      name: 'foreign',
      version: '1.0.0',
      kinds: () => ({
        nodes: [
          { kind: 'flowRoot', ...own },
          { kind: 'process', ...own, props: v.record(v.string(), v.unknown()) },
        ],
        edges: [],
      }),
      contribute: () => ({
        nodes: [
          { kind: 'flowRoot', id: 'flow', ...own },
          { kind: 'process', id: 'flow/sale', ...own, props: { step: 'счёт' } },
        ],
        edges: [],
      }),
      docs: () => [{ kind: 'process', owns: ['step'], section: () => [] }],
    };
    const files = render({ def: appOf([]), providers: [foreign] });
    expect(rowWith(page(files, 'index.md'), 'sale/index.md')).toContain('счёт');
  });

  test.each(BUILDABLE)('%s — дерево собирается', (_name, app) => {
    expect(() => new StateDocs({ def: app() }).files()).not.toThrow();
  });

  test('цели без узла и без цели', () => {
    const def = appOf([
      brokenProcess({
        a: stage({
          next: [
            { when: 'мимо', to: 'zz' },
            { when: 'конструктор', to: 'constructor' },
            { when: 'строка', outcome: 'toString' },
            { when: 'никуда' },
          ],
        }),
      }),
    ]);
    const flow = flowOf(def);
    expect(lineOf(flow, '- мимо')).toBe('   - мимо → `zz`');
    expect(lineOf(flow, '- конструктор')).toBe(
      '   - конструктор → `constructor`',
    );
    expect(lineOf(flow, '- строка')).toBe('   - строка → **toString**');
    expect(lineOf(flow, '- никуда')).toBe('   - никуда → —');
  });

  test('вложенный не в графе — код вместо ссылки, исходы именами; нет цели — `—`', () => {
    const inner = brokenProcess({}, 'inner');
    const def = appOf([
      brokenProcess({
        a: stage({
          nested: {
            process: inner,
            outcomes: { done: { to: 'a' }, lost: {} },
          },
        }),
      }),
    ]);
    expect(lineOf(flowOf(def), '- вложен')).toBe(
      '   - вложен `example/inner`: done → этап продолжается; lost → —',
    );
  });

  test('`next` на свой этап — его имя, `nested` на свой — «этап продолжается»', () => {
    const inner = brokenProcess({}, 'inner');
    const def = appOf([
      brokenProcess({
        a: stage({
          next: [{ when: 'ещё раз', to: 'a' }],
          nested: { process: inner, outcomes: { done: { to: 'a' } } },
        }),
      }),
      inner,
    ]);
    const flow = flowOf(def);
    expect(lineOf(flow, '- ещё раз')).toBe('   - ещё раз → Этап');
    expect(lineOf(flow, '- вложен')).toBe(
      '   - вложен [Проба](../inner/index.md): Готово → этап продолжается',
    );
  });

  test('«Код:» процесса — файл processes/; файл в модуле — промах', () => {
    const file = 'src/platform/domain/processes/task-path.process.ts';
    const found = new StateDocs(
      { def: ExampleAppDef },
      CodePaths.of(defaultLayout(), [file]),
    );
    const text = page(
      new Map(found.files().map((f) => [f.path, f.text])),
      PAGE,
    );
    expect(text).toContain(`Код: \`${file}\``);

    const missed = new StateDocs(
      { def: ExampleAppDef },
      CodePaths.of(defaultLayout(), [
        'src/platform/domain/todo/task-path.process.ts',
      ]),
    );
    expect(missed.codeCoverage().misses.map((m) => m.id)).toContain(
      'example/task-path',
    );
  });
});
