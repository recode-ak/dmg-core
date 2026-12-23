import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeviationRegistry } from './deviation-registry';
import type { ArchDebt, NodeDebt } from './deviation-registry.types';
import { Violation } from './violation';

// Сопоставление нарушений с записями реестра долга кода (D-111): корень
// путей Места — `/repo`, проект — `/repo/proj`, файлы проекта — `FILES`.
// Нарушение импорта несёт абсолютный путь файла (`Violation.file`); снимаются
// только ID из `debtIds` — доступы поставщика с `debt: true`.
const ROOT = '/repo';
const at = (path: string): string => `${ROOT}/${path}`;

const TASKS = 'proj/screen-code/tasks/tasks-screen.ts';
const LIST = 'proj/screen-code/list/list-screen.ts';
const FILES = [
  at(TASKS),
  at(LIST),
  at('proj/screen-code/card/public.ts'),
  at('proj/screen-code/card/card-view.ts'),
];
const DEBT_IDS: ReadonlySet<string> = new Set(['SCR-04']);

/** Реестр долга кода со строкой «Последний выданный ID» в шапке. */
const registry = (...entries: string[]): string =>
  [
    '# Долг кода',
    '**Последний выданный ID:** `DEBT-3`',
    '## 1. Отступления',
    ...entries,
  ].join('\n\n');

/** Запись `DEBT-1`: Место — glob'ы списком, поле Правило — как задано (`null` — без поля). */
const entry = (
  places: readonly string[],
  rule: string | null = '`SCR-04`',
  id = 'DEBT-1',
): string =>
  [
    `### ${id}: экран tasks показывает карточку мимо public.ts`,
    '- **Место:**',
    ...places.map((glob) => `  - \`${glob}\``),
    ...(rule === null ? [] : [`- **Правило:** ${rule}`]),
    "- **Признак:** `from '../card/card-view'`",
    '- **Корень:** `proj/screen-code/card/**`',
    '- **Триггер:** карточка получит вход для превью',
    '- **Причина:** превью карточки нужно до входа.',
  ].join('\n');

const deviations = (md: string): DeviationRegistry =>
  new DeviationRegistry({ md, idPrefix: 'DEBT', root: ROOT, files: FILES });

/** Нарушение `SCR-04` (чужой экран мимо входа) или другого ID в файле `file`. */
const past = (file: string, rule = 'SCR-04'): Violation =>
  new Violation(
    rule,
    `${file.slice('proj/'.length)} (screen-code) импортирует screen-code card мимо public.ts: ../card/card-view`,
    at(file),
  );

const lines = (violations: readonly Violation[]): string[] =>
  violations.map((v) => v.format());

describe('DeviationRegistry: сопоставление нарушений с записями (ARC-12)', () => {
  it('общий файл долга: записи других разделов отступлений не снимают и не мешают', () => {
    const md = registry(
      entry(['proj/screen-code/tasks/**']),
      '## Долг тестов',
      '**Последний выданный ID:** `T-DEBT-1`',
      entry(['proj/screen-code/list/**'], '`SCR-04`', 'T-DEBT-1'),
    );
    const outside = past(LIST);
    expect(
      lines(deviations(md).apply([past(TASKS), outside], DEBT_IDS)),
    ).toEqual([outside.format()]);
  });

  it('нарушение с ID записи в файле вне Места остаётся', () => {
    const registered = past(TASKS);
    const outside = past(LIST);
    const md = registry(entry(['proj/screen-code/tasks/**']));
    expect(
      lines(deviations(md).apply([registered, outside], DEBT_IDS)),
    ).toEqual([outside.format()]);
  });

  it('нарушение другого ID в файле Места остаётся', () => {
    const other = past(TASKS, 'SCR-03');
    const md = registry(entry(['proj/screen-code/tasks/**']));
    expect(lines(deviations(md).apply([other, past(TASKS)], DEBT_IDS))).toEqual(
      [other.format()],
    );
  });

  it('glob Места без снятого нарушения — ARC-12 «не нашло нарушения», другой glob записи снимает', () => {
    // `other-app/**` не находит файлов проекта — glob другого приложения, молчит.
    const md = registry(
      entry([
        'proj/screen-code/tasks/**',
        'proj/screen-code/card/**',
        'other-app/**',
      ]),
    );
    expect(lines(deviations(md).apply([past(TASKS)], DEBT_IDS))).toEqual([
      'ARC-12: DEBT-1: отступление SCR-04 не нашло нарушения (`proj/screen-code/card/**`) — сними glob или закрой запись',
    ]);
  });

  it('запись без поля Правило — не отступление: не снимает и не сверяется', () => {
    const registered = past(TASKS);
    const md = registry(
      entry(['proj/screen-code/tasks/**', 'proj/screen-code/card/**'], null),
    );
    expect(lines(deviations(md).apply([registered], DEBT_IDS))).toEqual([
      registered.format(),
    ]);
  });

  it('поле Правило без ID — ARC-12', () => {
    const registered = past(TASKS);
    const md = registry(
      entry(['proj/screen-code/tasks/**'], 'отступление от входа экрана'),
    );
    expect(lines(deviations(md).apply([registered], DEBT_IDS))).toEqual([
      registered.format(),
      'ARC-12: DEBT-1: поле Правило без ID',
    ]);
  });

  it('Место не находит файлов проекта — запись другого приложения: не сверяется', () => {
    // ARC-06 отступления не допускает, Правило DEBT-2 без ID: сверка дала бы ARC-12.
    const registered = past(TASKS);
    const md = registry(
      entry(['other-app/screen-code/**'], '`ARC-06`'),
      entry(['other-app/views/**'], 'без ID', 'DEBT-2'),
    );
    expect(lines(deviations(md).apply([registered], DEBT_IDS))).toEqual([
      registered.format(),
    ]);
  });
});

// Отступление от правила графа (D-120): запись с полем Узел — glob'ы id узлов.
// Граф приложения — корни `example` и `example-ui`; правило графа с `debt` —
// `SCR-01` (экран без UC), нарушение несёт узел (`Violation.node`).
const ABOUT = 'example-ui/about';
const HELP = 'example-ui/help';
const NODES: NodeDebt = {
  debtIds: new Set(['SCR-01']),
  roots: ['example', 'example-ui'],
  ids: [
    'example',
    'example/todo',
    'example-ui',
    'example-ui/tasks',
    ABOUT,
    HELP,
  ],
};

/** Запись `DEBT-2`: Узел — glob'ы списком, поле Правило — как задано (`null` — без поля). */
const nodeEntry = (
  nodes: readonly string[],
  rule: string | null = '`SCR-01`',
  id = 'DEBT-2',
): string =>
  [
    `### ${id}: экран без UC до второго пользователя`,
    '- **Узел:**',
    ...nodes.map((glob) => `  - \`${glob}\``),
    ...(rule === null ? [] : [`- **Правило:** ${rule}`]),
    '- **Триггер:** экран получит UC',
    '- **Причина:** справка без вызовов.',
  ].join('\n');

/** Нарушение правила графа на узле `node`: `SCR-01` или другого ID. */
const noUc = (node: string, rule = 'SCR-01'): Violation =>
  Violation.atNode(rule, `экран ${node} не вызывает ни одного UC`, node);

const applyNodes = (md: string, violations: readonly Violation[]): string[] =>
  lines(deviations(md).apply(violations, DEBT_IDS, NODES));

describe('DeviationRegistry: отступление от правила графа по Узлу (D-120)', () => {
  it('нарушение с ID записи на узле из Узла снимается, на узле вне Узла — остаётся', () => {
    const help = noUc(HELP);
    expect(
      applyNodes(registry(nodeEntry([ABOUT])), [noUc(ABOUT), help]),
    ).toEqual([help.format()]);
  });

  it('glob <корень>/* снимает нарушения нескольких узлов', () => {
    expect(
      applyNodes(registry(nodeEntry(['example-ui/*'])), [
        noUc(ABOUT),
        noUc(HELP),
      ]),
    ).toEqual([]);
  });

  it('узел есть, нарушения нет — ARC-12 «не нашло нарушения», другой узел записи снимает', () => {
    expect(
      applyNodes(registry(nodeEntry([ABOUT, 'example-ui/tasks'])), [
        noUc(ABOUT),
      ]),
    ).toEqual([
      'ARC-12: DEBT-2: отступление SCR-01 не нашло нарушения (`example-ui/tasks`) — сними узел или закрой запись',
    ]);
  });

  it('нарушение без узла или другого ID на узле из Узла не снимается', () => {
    // Строка правила с debt — нарушение без узла; SCR-05 записи не касается.
    const bare = new Violation('SCR-01', 'экраны без UC');
    const other = noUc(ABOUT, 'SCR-05');
    expect(applyNodes(registry(nodeEntry([ABOUT])), [bare, other])).toEqual([
      bare.format(),
      other.format(),
      `ARC-12: DEBT-2: отступление SCR-01 не нашло нарушения (\`${ABOUT}\`) — сними узел или закрой запись`,
    ]);
  });

  it('ID правила без debt в записи с Узлом — ARC-12, нарушение остаётся', () => {
    const plain = noUc(ABOUT, 'SCR-05');
    expect(
      applyNodes(registry(nodeEntry([ABOUT], '`SCR-05`')), [plain]),
    ).toEqual([
      plain.format(),
      'ARC-12: DEBT-2: правило SCR-05 отступления не допускает — нарушение остаётся',
    ]);
  });

  it('ID доступа слоя с debt в записи с Узлом — ARC-12 «по Узлу», нарушение остаётся', () => {
    const about = noUc(ABOUT);
    expect(
      applyNodes(registry(nodeEntry([ABOUT], '`SCR-04`')), [about]),
    ).toEqual([
      about.format(),
      'ARC-12: DEBT-2: правило SCR-04 по Узлу отступления не допускает — нарушение остаётся',
    ]);
  });

  it('ID правила графа с debt в записи с Местом — ARC-12 «по Месту», нарушение остаётся', () => {
    const about = noUc(ABOUT);
    const tasks = past(TASKS);
    expect(
      applyNodes(registry(entry(['proj/screen-code/tasks/**'], '`SCR-01`')), [
        tasks,
        about,
      ]),
    ).toEqual([
      tasks.format(),
      about.format(),
      'ARC-12: DEBT-1: правило SCR-01 по Месту отступления не допускает — нарушение остаётся',
    ]);
  });

  it('поле Правило без ID в записи с Узлом — ARC-12', () => {
    const about = noUc(ABOUT);
    expect(
      applyNodes(registry(nodeEntry([ABOUT], 'экран без UC')), [about]),
    ).toEqual([about.format(), 'ARC-12: DEBT-2: поле Правило без ID']);
  });

  it('корень свой, узла нет — ARC-12 «узел не найден»', () => {
    expect(applyNodes(registry(nodeEntry(['example-ui/gone'])), [])).toEqual([
      'ARC-12: DEBT-2: узел `example-ui/gone` не найден — сними узел или закрой запись',
    ]);
  });

  it('корень не из графа приложения — запись другого приложения: не сверяется', () => {
    // ARC-06 отступления не допускает, Правило DEBT-3 без ID: сверка дала бы ARC-12.
    const about = noUc(ABOUT);
    const md = registry(
      nodeEntry(['other-ui/about'], '`ARC-06`'),
      nodeEntry(['other-ui/*'], 'без ID', 'DEBT-3'),
    );
    expect(applyNodes(md, [about])).toEqual([about.format()]);
  });

  it('ARC-12 — после нарушений, записи Места и Узла в порядке реестра', () => {
    const list = past(LIST);
    const help = noUc(HELP);
    const md = registry(
      entry(['proj/screen-code/card/**']),
      nodeEntry(['example-ui/tasks']),
    );
    expect(applyNodes(md, [list, help])).toEqual([
      list.format(),
      help.format(),
      'ARC-12: DEBT-1: отступление SCR-04 не нашло нарушения (`proj/screen-code/card/**`) — сними glob или закрой запись',
      'ARC-12: DEBT-2: отступление SCR-01 не нашло нарушения (`example-ui/tasks`) — сними узел или закрой запись',
    ]);
  });
});

describe('DeviationRegistry: отказ конфигурации', () => {
  let base: string;
  let proj: string;

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'arch-deviations-')));
    proj = join(base, 'proj');
    mkdirSync(proj);
    writeFileSync(join(proj, 'page.ts'), 'export {};\n');
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  const debt = (over: Partial<ArchDebt> = {}): ArchDebt => ({
    root: base,
    code: 'debt.md',
    idPrefix: 'DEBT',
    ...over,
  });

  /** Сообщение отказа `read`. */
  function refusal(input: ArchDebt, project = proj): string {
    try {
      DeviationRegistry.read(input, project);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    return 'не бросил';
  }

  it('реестра нет — отказ', () => {
    expect(refusal(debt({ code: 'docs/debt.md' }))).toBe(
      `ArchApp.debt — нет реестра: ${join(base, 'docs', 'debt.md')}`,
    );
  });

  it('idPrefix не DEBT и не <X>-DEBT — отказ', () => {
    writeFileSync(join(base, 'debt.md'), registry());
    expect(refusal(debt({ idPrefix: 'DEBT-UI' }))).toBe(
      'ArchApp.debt.idPrefix — DEBT или одна буква и -DEBT (C-DEBT): DEBT-UI',
    );
    expect(refusal(debt({ idPrefix: 'C-DEBT' }))).toBe('не бросил');
    expect(refusal(debt())).toBe('не бросил');
  });

  it('ArchApp.project вне debt.root — отказ', () => {
    const repo = join(base, 'repo');
    mkdirSync(repo);
    writeFileSync(join(repo, 'debt.md'), registry());
    expect(refusal(debt({ root: repo }))).toBe(
      `ArchApp.debt.root — ArchApp.project вне корня: ${proj}`,
    );
  });
});
