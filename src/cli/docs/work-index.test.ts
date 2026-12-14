import { afterEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DocReport } from './doc-report';
import type { WorkEntry } from './docs.types';
import { MarkdownDoc } from './markdown-doc';
import { WorkIndex } from './work-index';

/** Текст документа из строк, с переводом строки в конце. */
const md = (...lines: string[]) => `${lines.join('\n')}\n`;

/** Записи каталога: имя с `/` на конце — каталог. */
const entries = (...names: string[]): WorkEntry[] =>
  names.map((name) =>
    name.endsWith('/')
      ? { name: name.slice(0, -1), dir: true }
      : { name, dir: false },
  );

type Case = {
  readonly index?: string;
  readonly archiveIndex?: string;
  readonly root?: string[];
  readonly works?: string[];
  readonly maps?: string[];
  readonly archive?: string[];
  /** Индексы, входящие в дерево документов */
  readonly inTree?: string[];
  /** Пути, которые есть на диске сверх записей каталогов */
  readonly disk?: string[];
};

/** Нарушения DOC-12 строками «путь[:строка] — суть» */
function check(input: Case): string[] {
  const works = entries(...(input.works ?? []));
  const maps = entries(...(input.maps ?? []));
  const archive = entries(...(input.archive ?? []));
  const disk = new Set([
    ...works.map((e) => `work/works/${e.name}`),
    ...maps.map((e) => `work/maps/${e.name}`),
    ...archive.map((e) => `work/archive/${e.name}`),
    ...(input.disk ?? []),
  ]);
  const into = new DocReport();
  new WorkIndex({
    index:
      input.index === undefined
        ? undefined
        : new MarkdownDoc('work/index.md', input.index),
    archiveIndex:
      input.archiveIndex === undefined
        ? undefined
        : new MarkdownDoc('work/archive/index.md', input.archiveIndex),
    root: entries(...(input.root ?? [])),
    works,
    maps,
    archive,
    inTree: (path) => (input.inTree ?? []).includes(path),
    exists: (path) => disk.has(path.replace(/\/$/, '')),
  }).report(into);
  return into.violations().map((v) => {
    expect(v.rule).toBe('DOC-12');
    return v.message;
  });
}

/** Индекс с живыми разделами: строки разделов «В работе» и «Ждёт выпуска» */
const index = (active: string[], waiting: string[] = []) =>
  md(
    '# Работы',
    '',
    '## В работе',
    '',
    ...active,
    '',
    '## Ждёт выпуска',
    '',
    ...waiting,
    '',
    '## Очередь',
    '',
    'Пусто.',
  );

describe('нет индекса работ', () => {
  test('без work/index.md проверка молчит, что бы ни лежало в work/', () => {
    expect(
      check({
        root: ['2026-12-14-old/'],
        works: ['2026-12-14-a/', 'x.md'],
        archive: ['2026-12-01-b/'],
      }),
    ).toEqual([]);
  });
});

describe('запись работы названа в живом разделе', () => {
  test('ссылка на файл внутри записи из «В работе» и на саму запись из «Ждёт выпуска» — молчит', () => {
    expect(
      check({
        index: index(
          ['| [a](./works/2026-12-14-a/spec.md) | трек |'],
          ['- [b](works/2026-12-13-b/) — слита'],
        ),
        works: ['2026-12-14-a/', '2026-12-13-b/'],
        disk: ['work/works/2026-12-14-a/spec.md'],
      }),
    ).toEqual([]);
  });

  test('записи нет в индексе — нарушение на запись', () => {
    expect(
      check({
        index: index(['- [a](./works/2026-12-14-a/spec.md) — трек']),
        works: ['2026-12-14-a/', '2026-12-14-lost/'],
        disk: ['work/works/2026-12-14-a/spec.md'],
      }),
    ).toEqual([
      'work/works/2026-12-14-lost — запись работы не названа в work/index.md: добавь строку со ссылкой в «В работе» или «Ждёт выпуска» либо перенеси запись в work/archive/',
    ]);
  });

  test('ссылка только из другого раздела индекса записью не считается', () => {
    const text = md(
      '# Работы',
      '',
      '## В работе',
      '',
      'Пусто.',
      '',
      '## Очередь',
      '',
      '- [a](./works/2026-12-14-a/spec.md) — следующая',
    );
    expect(
      check({
        index: text,
        works: ['2026-12-14-a/'],
        disk: ['work/works/2026-12-14-a/spec.md'],
      }),
    ).toEqual([
      expect.stringContaining(
        'work/works/2026-12-14-a — запись работы не названа',
      ),
    ]);
  });

  test('раздел закрывает заголовок `#` или `##` вне кода; `###`, заголовок в блоке кода и закрывающие `#` — нет', () => {
    const named = (...body: string[]) =>
      check({
        index: md('# Работы', '', ...body),
        works: ['2026-12-14-a/'],
        disk: ['work/works/2026-12-14-a/spec.md'],
      });
    const link = '- [a](./works/2026-12-14-a/spec.md) — трек';
    const lost = [
      expect.stringContaining(
        'work/works/2026-12-14-a — запись работы не названа',
      ),
    ];
    expect(named('## В работе', '', '# Другое', '', link)).toEqual(lost);
    expect(named('## В работе', '', '## Очередь', '', link)).toEqual(lost);
    expect(named('## В работе', '', '### Трек 1', '', link)).toEqual([]);
    expect(
      named('## В работе', '', '```', '## Очередь', '```', '', link),
    ).toEqual([]);
    expect(named('## В работе ##', '', link)).toEqual([]);
  });

  test('имя записи — начало имени соседней: ссылка на соседа запись не называет', () => {
    expect(
      check({
        index: index(['- [ab](./works/2026-12-14-ab/spec.md) — трек']),
        works: ['2026-12-14-a/', '2026-12-14-ab/'],
        disk: ['work/works/2026-12-14-ab/spec.md'],
      }),
    ).toEqual([
      expect.stringContaining('work/works/2026-12-14-a — запись работы'),
    ]);
  });
});

describe('запись работы — каталог в work/works/', () => {
  test('файл в work/works/ — нарушение, даже названный в индексе', () => {
    expect(
      check({
        index: index(['- [x](./works/2026-12-14-x.md) — малая']),
        works: ['2026-12-14-x.md'],
      }),
    ).toEqual([
      'work/works/2026-12-14-x.md — запись работы — каталог: перенеси в work/works/2026-12-14-x/work.md',
    ]);
  });

  test('запись с датой в корне work/ — нарушение; служебные файлы корня — нет', () => {
    expect(
      check({
        index: index([]),
        root: [
          'index.md',
          'observations.md',
          'queue.md',
          'works/',
          'maps/',
          'archive/',
          '2026-12-14-a/',
          '2026-12-13-b.md',
        ],
      }),
    ).toEqual([
      'work/2026-12-13-b.md — запись работы лежит в корне work/: перенеси в work/works/2026-12-13-b/work.md',
      'work/2026-12-14-a — запись работы лежит в корне work/: перенеси в work/works/',
    ]);
  });
});

describe('состав корня work/', () => {
  test('каталог без даты в корне work/ — нарушение', () => {
    expect(check({ index: index([]), root: ['draft/'] })).toEqual([
      'work/draft — запись работы без даты лежит в корне work/: перенеси в work/works/<дата>-draft/',
    ]);
  });

  test('файл не .md в корне work/ — нарушение', () => {
    expect(check({ index: index([]), root: ['notes.txt'] })).toEqual([
      'work/notes.txt — в корне work/ — только индекс, наблюдения и очередь: перенеси в каталог записи работы',
    ]);
  });

  test('файл .md без даты в корне work/ — нарушение', () => {
    expect(check({ index: index([]), root: ['plan.md'] })).toEqual([
      'work/plan.md — в корне work/ — только индекс, наблюдения и очередь: перенеси в каталог записи работы',
    ]);
  });

  test('известные файлы и каталоги корня — молчит', () => {
    expect(
      check({
        index: index([]),
        root: [
          'index.md',
          'observations.md',
          'queue.md',
          'works/',
          'maps/',
          'archive/',
        ],
      }),
    ).toEqual([]);
  });

  test('известное имя другого вида — нарушение: каталог index.md, файл works', () => {
    expect(check({ index: index([]), root: ['index.md/', 'works'] })).toEqual([
      'work/index.md — запись работы без даты лежит в корне work/: перенеси в work/works/<дата>-index.md/',
      'work/works — в корне work/ — только индекс, наблюдения и очередь: перенеси в каталог записи работы',
    ]);
  });
});

describe('карта треков', () => {
  test('карта названа в живом разделе — молчит, не названа — нарушение', () => {
    expect(
      check({
        index: index(['- [карта](./maps/big.md) — три трека']),
        maps: ['big.md', 'lost.md'],
      }),
    ).toEqual([
      'work/maps/lost.md — карта треков не названа в work/index.md: добавь строку со ссылкой в «В работе» или «Ждёт выпуска» либо перенеси карту в work/archive/',
    ]);
  });
});

describe('карта треков — файл .md', () => {
  const ONLY_MAPS =
    'в work/maps/ — только карты .md: перенеси в каталог записи работы';

  test('файл другого вида в work/maps/ — нарушение', () => {
    expect(check({ index: index([]), maps: ['scheme.png'] })).toEqual([
      `work/maps/scheme.png — ${ONLY_MAPS}`,
    ]);
  });

  test('каталог в work/maps/ — нарушение', () => {
    expect(check({ index: index([]), maps: ['img/'] })).toEqual([
      `work/maps/img — ${ONLY_MAPS}`,
    ]);
  });
});

describe('архив', () => {
  test('запись архива названа в индексе архива — молчит, не названа — нарушение', () => {
    expect(
      check({
        index: index([]),
        archiveIndex: md(
          '# Архив работ',
          '',
          '| Работа | Итог |',
          '|---|---|',
          '| [a](./2026-12-01-a/summary.md) | выпущена |',
          '| [m](./2026-12-02-m.md) | малая |',
        ),
        archive: [
          'index.md',
          '2026-12-01-a/',
          '2026-12-02-m.md',
          '2026-12-03-c/',
        ],
        disk: ['work/archive/2026-12-01-a/summary.md'],
      }),
    ).toEqual([
      'work/archive/2026-12-03-c — запись архива не названа в work/archive/index.md: добавь строку со ссылкой',
    ]);
  });

  test('в архиве есть записи, индекса архива нет — одно нарушение на индекс', () => {
    expect(
      check({ index: index([]), archive: ['2026-12-01-a/', '2026-12-02-b/'] }),
    ).toEqual([
      'work/archive/index.md — нет индекса архива, записей в архиве — 2: заведи файл со строкой на каждую запись',
    ]);
  });

  test('пустой архив без индекса — молчит', () => {
    expect(check({ index: index([]) })).toEqual([]);
  });
});

describe('ссылка индекса ведёт на существующую запись', () => {
  const dangling = index(['- [gone](./works/2026-12-14-gone/spec.md) — трек']);

  test('индекс вне дерева документов — нарушение со строкой', () => {
    expect(check({ index: dangling })).toEqual([
      'work/index.md:5 — пути works/2026-12-14-gone/spec.md нет: поправь ссылку или убери строку',
    ]);
  });

  test('индекс в дереве документов — молчит: ссылку держит DOC-04', () => {
    expect(check({ index: dangling, inTree: ['work/index.md'] })).toEqual([]);
  });

  test('ссылка индекса архива на несуществующую запись — нарушение; ссылка из индекса наружу work/ не проверяется', () => {
    expect(
      check({
        index: index(['- [план](../docs/roadmap/index.md) — очередь']),
        archiveIndex: md(
          '# Архив',
          '',
          '- [a](./2026-12-01-a/summary.md) — нет',
        ),
        archive: ['index.md'],
      }),
    ).toEqual([
      'work/archive/index.md:3 — пути 2026-12-01-a/summary.md нет: поправь ссылку или убери строку',
    ]);
  });

  test('ссылка живого раздела на индекс архива, которого нет, — нарушение', () => {
    expect(
      check({ index: index(['- [архив](./archive/index.md) — закрытое']) }),
    ).toEqual([
      'work/index.md:5 — пути archive/index.md нет: поправь ссылку или убери строку',
    ]);
  });

  test('файл внутри записи, которого нет, при существующей записи — нарушение', () => {
    expect(
      check({
        index: index(['- [a](./works/2026-12-14-a/spec.md) — трек']),
        works: ['2026-12-14-a/'],
      }),
    ).toEqual([
      'work/index.md:5 — пути works/2026-12-14-a/spec.md нет: поправь ссылку или убери строку',
    ]);
  });
});

describe('вход с диска', () => {
  let root = '';
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test('записи читаются из work/, скрытые пропущены, индексы — через read', () => {
    root = mkdtempSync(join(tmpdir(), 'work-index-'));
    const files: Record<string, string> = {
      'work/index.md': index(['- [a](./works/2026-12-14-a/spec.md) — трек']),
      'work/works/2026-12-14-a/spec.md': '# a\n',
      'work/works/2026-12-14-lost/work.md': '# lost\n',
      'work/works/.DS_Store': '',
      'work/archive/2026-12-01-old/summary.md': '# old\n',
      'work/archive/.gitkeep': '',
    };
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    const into = new DocReport();
    WorkIndex.read(
      root,
      {
        docs: [],
        targets: new Map(),
        exists: (path) => existsSync(join(root, path)),
        missingEntries: [],
      },
      (path) =>
        existsSync(join(root, path))
          ? new MarkdownDoc(path, readFileSync(join(root, path), 'utf8'))
          : undefined,
    ).report(into);
    expect(into.violations().map((v) => v.message.split(' — ')[0])).toEqual([
      'work/archive/index.md',
      'work/works/2026-12-14-lost',
    ]);
  });
});
