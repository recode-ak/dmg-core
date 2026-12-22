import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import {
  checkArgs,
  checkCovers,
  coversOf,
  coversReport,
  e2eMissing,
  exitCode,
  type GitRun,
  handoverSections,
  impactOf,
  lastCodeChangeAt,
  lastHandover,
  phasePaths,
  unnamedImpact,
} from './covers-check';
import { type DocFile, readDocs } from './docs-check';

const doc = (covers: string[], path = 'docs/concepts/uc-path.md'): DocFile => ({
  path,
  text: `---\ncovers:\n${covers.map((c) => `  - ${c}`).join('\n')}\n---\n\n# Путь UC\n`,
});

describe('coversOf: front-matter', () => {
  it('список путей и шаблонов из covers:', () => {
    expect(
      coversOf(doc(['src/app/uow.ts', 'src/app/use-case/**']).text),
    ).toEqual(['src/app/uow.ts', 'src/app/use-case/**']);
  });

  it('без front-matter — пусто', () => {
    expect(coversOf('# Гайд\n\n---\ncovers:\n  - src/x.ts\n---\n')).toEqual([]);
  });
});

describe('checkCovers: исходник позже документа', () => {
  const time: Record<string, number> = {
    'docs/concepts/uc-path.md': 200,
    'src/app/uow.ts': 100,
    'src/app/use-case/**': 300,
  };
  const changedAt = (path: string) => time[path];
  const exists = (path: string) => path in time;
  const verifiedAt = () => undefined;

  it('исходник не менялся после документа — тихо', () => {
    expect(
      checkCovers([doc(['src/app/uow.ts'])], exists, changedAt, verifiedAt),
    ).toEqual({
      missing: [],
      stale: [],
    });
  });

  it('исходник менялся позже документа — warn со списком документа', () => {
    const docs = [doc(['src/app/uow.ts', 'src/app/use-case/**'])];
    expect(checkCovers(docs, exists, changedAt, verifiedAt)).toEqual({
      missing: [],
      stale: [
        'docs/concepts/uc-path.md: src/app/use-case/** менялся позже документа',
      ],
    });
  });

  it('документ без истории (новый) — свежий', () => {
    const docs = [doc(['src/app/use-case/**'], 'docs/concepts/new.md')];
    expect(checkCovers(docs, exists, changedAt, verifiedAt).stale).toEqual([]);
  });

  it('путь из covers не найден — нарушение', () => {
    expect(
      checkCovers([doc(['src/app/gone.ts'])], exists, changedAt, verifiedAt),
    ).toEqual({
      missing: [
        'docs/concepts/uc-path.md: covers — нет файлов src/app/gone.ts',
      ],
      stale: [],
    });
  });

  it('без changedAt (check без --strict) — отставание не считается, нарушения те же', () => {
    const docs = [
      doc(['src/app/use-case/**', 'src/app/gone.ts']),
      {
        path: 'docs/y.md',
        text: '---\nverified: abc123\ncovers:\n  - src/app/uow.ts\n---\n# Y\n',
      },
    ];
    expect(checkCovers(docs, exists, undefined, verifiedAt)).toEqual({
      missing: [
        'docs/concepts/uc-path.md: covers — нет файлов src/app/gone.ts',
        'docs/y.md: verified — нет коммита abc123',
      ],
      stale: [],
    });
  });

  it('covers: в неразобранной форме — нарушение, а не тишина', () => {
    const inline: DocFile = {
      path: 'docs/x.md',
      text: '---\ncovers: [src/app/uow.ts]\n---\n# X\n',
    };
    expect(
      checkCovers([inline], exists, changedAt, verifiedAt).missing,
    ).toEqual([
      'docs/x.md: covers — не разобран, нужен список строк «  - путь»',
    ]);
  });
});

describe('coversReport: режим шага', () => {
  const input = {
    docs: [doc(['src/app/uow.ts', 'src/app/gone.ts'])],
    exists: (path: string) => path !== 'src/app/gone.ts',
    changedAt: (path: string) => (path === 'src/app/uow.ts' ? 300 : 200),
    verifiedAt: () => undefined,
  };
  const missing = [
    'docs/concepts/uc-path.md: covers — нет файлов src/app/gone.ts',
  ];

  it('check (без --strict) — пути без файлов, отставание не считается', () => {
    expect(coversReport(input, false)).toEqual({ missing, stale: [] });
  });

  it('--strict (гейт выпуска) — ещё и отставание', () => {
    expect(coversReport(input, true)).toEqual({
      missing,
      stale: [
        'docs/concepts/uc-path.md: src/app/uow.ts менялся позже документа',
      ],
    });
  });
});

describe('lastCodeChangeAt: время последней правки кода по git log -p', () => {
  const commit = (time: number, ...lines: string[]) =>
    [
      `@${time}`,
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,2 @@',
      ...lines,
    ].join('\n');

  it('коммит только с комментариями пропускается — время предыдущего', () => {
    const log = [
      commit(30, '-/**', '- * Длинно.', '- */', '+/** Коротко. */'),
      commit(20, '-// старое', '+// новое', '+', '-  * строка'),
      commit(10, '-const a = 1;', '+const a = 2;'),
    ].join('\n');
    expect(lastCodeChangeAt(log)).toBe(10);
  });

  it('правка кода — время этого коммита', () => {
    const log = [
      commit(30, '+export const b = 1;'),
      commit(10, '+const a = 1;'),
    ].join('\n');
    expect(lastCodeChangeAt(log)).toBe(30);
  });

  it('код с комментарием в конце строки — правка кода', () => {
    expect(lastCodeChangeAt(commit(5, '+run(); // шаг'))).toBe(5);
  });

  it('код после однострочного JSDoc — правка кода', () => {
    expect(lastCodeChangeAt(commit(5, '+/** x */ const a = 1;'))).toBe(5);
  });

  it('только комментарии во всей истории — undefined', () => {
    expect(lastCodeChangeAt(commit(5, '+// x'))).toBeUndefined();
  });

  it('заголовки diff не считаются строками кода', () => {
    expect(lastCodeChangeAt(commit(7))).toBeUndefined();
  });
});

describe('exitCode: код выхода docs:covers', () => {
  const stale = { missing: [], stale: ['d: s менялся позже документа'] };
  const missing = { missing: ['d: covers — нет файлов s'], stale: [] };

  it('отставание — 0 в check, 1 со --strict', () => {
    expect(exitCode(stale, false)).toBe(0);
    expect(exitCode(stale, true)).toBe(1);
  });

  it('нет файлов covers — 1 всегда; чисто — 0', () => {
    expect(exitCode(missing, false)).toBe(1);
    expect(exitCode({ missing: [], stale: [] }, true)).toBe(0);
  });
});

describe('checkCovers: verified — документ сверен с кодом на коммите', () => {
  const time: Record<string, number> = {
    'docs/concepts/uc-path.md': 200,
    'src/app/use-case/**': 300,
  };
  const changedAt = (path: string) => time[path];
  const exists = (path: string) => path in time;
  const commits: Record<string, number> = { abc1234: 300, old5678: 250 };
  const verifiedAt = (sha: string) => commits[sha];
  const verified = (sha: string): DocFile => ({
    path: 'docs/concepts/uc-path.md',
    text: `---\ncovers:\n  - src/app/use-case/**\nverified: ${sha}\n---\n\n# Путь UC\n`,
  });

  it('verified не раньше правки кода — тихо', () => {
    expect(
      checkCovers([verified('abc1234')], exists, changedAt, verifiedAt),
    ).toEqual({ missing: [], stale: [] });
  });

  it('verified раньше правки кода — warn', () => {
    expect(
      checkCovers([verified('old5678')], exists, changedAt, verifiedAt).stale,
    ).toEqual([
      'docs/concepts/uc-path.md: src/app/use-case/** менялся позже документа',
    ]);
  });

  it('неизвестный коммит в verified — нарушение', () => {
    expect(
      checkCovers([verified('nope000')], exists, changedAt, verifiedAt).missing,
    ).toEqual(['docs/concepts/uc-path.md: verified — нет коммита nope000']);
  });
});

describe('impactOf: документы по изменённым путям', () => {
  const docs = [
    doc(['src/app/uow.ts', 'src/app/use-case/**']),
    doc(['src/domain/aggregate/**'], 'docs/guides/aggregate.md'),
  ];

  it('путь совпал с covers (файл или шаблон) — документ в списке', () => {
    expect(impactOf(docs, ['src/app/use-case/from-def.ts'])).toEqual([
      'docs/concepts/uc-path.md',
    ]);
    expect(
      impactOf(docs, ['src/app/uow.ts', 'src/domain/aggregate/ar.ts']),
    ).toEqual(['docs/concepts/uc-path.md', 'docs/guides/aggregate.md']);
  });

  it('не совпал — пусто', () => {
    expect(impactOf(docs, ['src/kernel/result.ts', 'docs/index.md'])).toEqual(
      [],
    );
  });

  it('путь через node_modules или репо пакета и каталог — совпадают', () => {
    expect(impactOf(docs, ['node_modules/dmg-core/src/app/uow.ts'])).toEqual([
      'docs/concepts/uc-path.md',
    ]);
    expect(impactOf(docs, ['/home/u/dmg-core/src/domain/'])).toEqual([
      'docs/guides/aggregate.md',
    ]);
  });
});

/** Текст из строк, с переводом строки в конце. */
const md = (...lines: string[]) => `${lines.join('\n')}\n`;

describe('handoverSections: разделы «Сдача» брифа', () => {
  it('нет раздела «Сдача» — undefined', () => {
    expect(handoverSections(md('# Бриф', '## 1. Цель', 'текст'))).toBe(
      undefined,
    );
  });

  it('раздел — до заголовка того же уровня; глубже — внутри', () => {
    const text = md(
      '## 1. Цель',
      'до',
      '## 14. Сдача',
      'внутри',
      '### Документы',
      'тоже',
      '## 15. Хвосты',
      'после',
    );
    expect(handoverSections(text)).toBe(
      md('## 14. Сдача', 'внутри', '### Документы', 'тоже').trimEnd(),
    );
  });

  it('два раздела «Сдача» — оба; «Сдача» в блоке кода — не раздел', () => {
    const text = md(
      '```',
      '## Сдача',
      'код',
      '```',
      '## Сдача',
      'а',
      '## Сдача добавки',
      'б',
    );
    expect(handoverSections(text)).toBe(
      md('## Сдача', 'а', '## Сдача добавки', 'б').trimEnd(),
    );
  });

  it('блок кода закрывает ограда того же знака не короче — чужая ограда внутри не закрывает', () => {
    for (const [open, inner] of [
      ['~~~', '```'],
      ['````', '```'],
    ] as const) {
      const text = md(open, inner, '## Сдача', 'код', open, '## Сдача', 'а');
      expect(handoverSections(text)).toBe(md('## Сдача', 'а').trimEnd());
    }
  });

  it('ограда — три знака и отступ до трёх пробелов; «~~зачёркнуто~~», «``код``» и отступ 4 — не ограда', () => {
    for (const line of ['~~старое~~ снято', '``код`` в начале', '    ```']) {
      expect(handoverSections(md(line, '## Сдача', 'а'))).toBe(
        md('## Сдача', 'а').trimEnd(),
      );
    }
    expect(handoverSections(md('   ```', '## Сдача', '   ```'))).toBe(
      undefined,
    );
  });

  it('CRLF — заголовок «Сдача» находится', () => {
    expect(handoverSections('# Бриф\r\n## Сдача\r\nа\r\n')).toBe(
      md('## Сдача', 'а').trimEnd(),
    );
  });
});

describe('lastHandover: последний раздел «Сдача»', () => {
  it('две «Сдачи» — только последняя; глубже — внутри неё', () => {
    const text = md(
      '## Сдача',
      'а',
      '## Сдача добавки',
      'б',
      '### Сдача ниже',
      'в',
      '## Хвосты',
    );
    expect(lastHandover(text)).toBe(
      md('## Сдача добавки', 'б', '### Сдача ниже', 'в').trimEnd(),
    );
  });

  it('нет раздела — undefined', () => {
    expect(lastHandover(md('# Бриф'))).toBe(undefined);
  });
});

describe('e2eMissing: строка «bun run e2e» с итогом в сдаче', () => {
  const cli = ['src/cli/main.ts'];
  const handover = (...lines: string[]) => md('# Бриф', '## Сдача', ...lines);

  it('путь CLI и строка с итогом — строка есть', () => {
    expect(
      e2eMissing(cli, handover('- `bun run e2e` — зелёный.')),
    ).toBeUndefined();
  });

  it('путь CLI, строки нет — первый путь, который требует e2e', () => {
    const paths = ['docs/a.md', 'src/cli/main.ts', 'package.json'];
    expect(e2eMissing(paths, handover('- гейт зелёный'))).toBe(
      'src/cli/main.ts',
    );
  });

  it('строка без итога — пропуск', () => {
    expect(e2eMissing(cli, handover('- `bun run e2e` — после коммита'))).toBe(
      'src/cli/main.ts',
    );
  });

  it.each([
    '- `bun run e2e` — Зелёный',
    '- `bun run e2e` — зеленый',
    '- `bun run e2e`: e2e: ok',
    '- bun run e2e — прошёл',
    '- bun run e2e — прошел',
    '- `bun run e2e` — красный: состав поставки',
    '- `bun run e2e` — упал',
    '- `bun run e2e` — код 0',
    '- `bun run e2e` — не запущено: правка без CLI',
    '| e2e | `bun run e2e` | зелёный |',
  ])('форма с итогом: %s', (line) => {
    expect(e2eMissing(cli, handover(line))).toBeUndefined();
  });

  it.each([
    'package.json',
    'scripts/consumer-e2e.sh',
    'scripts/consumer-check.ts',
    'src/cli/scaffold/project-scaffold.ts',
    'src/cli/main.test.ts',
    'src/gen/kinds/app-wiring.ts',
    'biome-plugins/dom-14-no-clock.grit',
  ])('путь %s — строка нужна', (path) => {
    expect(e2eMissing([path], handover('- нет'))).toBe(path);
  });

  it.each([
    'src/kernel/x.ts',
    'docs/reference/mutate.md',
    'scripts/docs-impact.ts',
    'src/clix.ts',
    'scripts/consumer-e2e.sh.bak',
    'src/generate.ts',
  ])('путь %s — строка не нужна', (path) => {
    expect(e2eMissing([path], handover('- нет'))).toBeUndefined();
  });

  it.each(['- `bun run e2e` — book', '- `bun run e2e` — okay'])(
    '«ok» внутри слова — не итог: %s',
    (line) => {
      expect(e2eMissing(cli, handover(line))).toBe('src/cli/main.ts');
    },
  );

  it('строка e2e вне раздела «Сдача» — пропуск', () => {
    const text = md('# Бриф', '- `bun run e2e` — зелёный', '## Сдача', '- нет');
    expect(e2eMissing(cli, text)).toBe('src/cli/main.ts');
  });

  it('строка e2e в ограде кода — пропуск', () => {
    const text = handover('```', 'bun run e2e # зелёный', '```');
    expect(e2eMissing(cli, text)).toBe('src/cli/main.ts');
  });

  it('ограда из четырёх знаков не закрывается тремя — строка внутри не читается', () => {
    const text = handover('````', '```', '- `bun run e2e` — зелёный', '````');
    expect(e2eMissing(cli, text)).toBe('src/cli/main.ts');
  });

  it('ограда кончилась — строка после неё читается', () => {
    const text = handover('```', 'x', '```', '- `bun run e2e` — зелёный');
    expect(e2eMissing(cli, text)).toBeUndefined();
  });
});

describe('unnamedImpact: документы docs:impact, не названные в сдаче', () => {
  const impacted = ['docs/reference/docs-format.md', 'docs/reference/a.md'];

  it('строка с путём и «обновлён» или «не затронут» — названо', () => {
    const handover = md(
      '## Сдача',
      '- `docs/reference/docs-format.md` — обновлён (§ 12).',
      '- `docs/reference/a.md` — не затронут, потому что правка внутренняя.',
    );
    expect(unnamedImpact(impacted, handover)).toEqual([]);
  });

  it('путь без «обновлён» или «не затронут» — не названо', () => {
    const handover = md(
      '## Сдача',
      '- `docs/reference/docs-format.md` — смотрел.',
      '- `docs/reference/a.md` — обновлён.',
    );
    expect(unnamedImpact(impacted, handover)).toEqual([
      'docs/reference/docs-format.md',
    ]);
  });

  it('путь не назван или назван вне «Сдачи» — не названо', () => {
    const handover = md(
      '## 9. Документы',
      '- `docs/reference/a.md` — обновлён.',
      '## Сдача',
      '- `docs/reference/docs-format.md` — обновлён.',
    );
    expect(unnamedImpact(impacted, handover)).toEqual(['docs/reference/a.md']);
  });

  it('путь — частью другого пути, слева или справа, — не засчитан', () => {
    for (const line of [
      '- `docs/reference/a.md.orig` — обновлён.',
      '- `old/docs/reference/a.md` — обновлён.',
    ]) {
      expect(
        unnamedImpact(['docs/reference/a.md'], md('## Сдача', line)),
      ).toEqual(['docs/reference/a.md']);
    }
  });

  it('словоформы: «Обновлён», «не затронуто», «не затронута» — названо', () => {
    const handover = md(
      '## Сдача',
      '`docs/reference/docs-format.md` — Обновлён.',
      '`docs/reference/a.md` — не затронуто: правка внутренняя.',
    );
    expect(unnamedImpact(impacted, handover)).toEqual([]);
  });

  it('нет документов — пусто', () => {
    expect(unnamedImpact([], md('## Сдача'))).toEqual([]);
  });

  it('ссылка markdown и `./` перед путём от корня — названо', () => {
    const handover = md(
      '## Сдача',
      '- [docs-format.md](../../../../docs/reference/docs-format.md) — обновлён.',
      '- ./docs/reference/a.md — не затронут: правка внутренняя.',
    );
    expect(unnamedImpact(impacted, handover)).toEqual([]);
  });

  it('`.../` перед путём — не относительный путь, не засчитан', () => {
    const handover = md('## Сдача', '- `.../docs/reference/a.md` — обновлён.');
    expect(unnamedImpact(['docs/reference/a.md'], handover)).toEqual([
      'docs/reference/a.md',
    ]);
  });

  it('«не обновлён» — не пометка', () => {
    const handover = md('## Сдача', '- `docs/reference/a.md` — не обновлён.');
    expect(unnamedImpact(['docs/reference/a.md'], handover)).toEqual([
      'docs/reference/a.md',
    ]);
  });
});

describe('checkArgs: аргументы docs:impact --check', () => {
  it('файл и база в любом порядке', () => {
    const want = { file: 'b.md', base: 'abc' };
    expect(checkArgs(['--check', 'b.md', '--base', 'abc'])).toEqual(want);
    expect(checkArgs(['--base', 'abc', '--check', 'b.md'])).toEqual(want);
  });

  it('нет файла, нет базы, база — флаг, лишний аргумент или флаг — undefined', () => {
    for (const args of [
      ['--check', 'b.md'],
      ['--check', '--base', 'abc'],
      ['--check', 'b.md', '--base'],
      ['--check', 'b.md', '--base', '--x'],
      ['--check', 'b.md', 'c.md', '--base', 'abc'],
      ['--check', 'b.md', '--base', 'abc', '--x'],
    ]) {
      expect(checkArgs(args)).toBe(undefined);
    }
  });
});

describe('phasePaths: пути фазы против базы', () => {
  /** Подставной git: ответы по первому аргументу, вызовы — в `calls` */
  function fakeGit(
    answers: Record<string, { ok?: boolean; out?: string; err?: string }>,
  ) {
    const calls: string[][] = [];
    const git: GitRun = (args) => {
      calls.push([...args]);
      const answer = answers[args[0] ?? ''] ?? {};
      return {
        ok: answer.ok ?? true,
        code: answer.ok === false ? 1 : 0,
        out: answer.out ?? '',
        err: answer.err ?? '',
      };
    };
    return { git, calls };
  }

  it('рабочее дерево против базы без переименований и новые файлы вне git', () => {
    const { git, calls } = fakeGit({
      diff: { out: 'src/a.ts\n src/b.ts \n\n' },
      'ls-files': { out: 'src/new.ts\n' },
    });
    expect(phasePaths('abc', git)).toEqual({
      paths: ['src/a.ts', 'src/b.ts', 'src/new.ts'],
    });
    expect(calls).toEqual([
      ['rev-parse', '--verify', '--quiet', 'abc^{commit}'],
      ['diff', '--name-only', '--no-renames', 'abc'],
      ['ls-files', '--others', '--exclude-standard'],
    ]);
  });

  it('база не коммит — отказ до diff', () => {
    const { git, calls } = fakeGit({ 'rev-parse': { ok: false } });
    expect(phasePaths('нет', git)).toEqual({
      error: 'нет коммита нет: --base — коммит до фазы',
    });
    expect(calls).toHaveLength(1);
  });

  it('сбой diff или ls-files — отказ с сообщением git', () => {
    expect(
      phasePaths('abc', fakeGit({ diff: { ok: false, err: ' плохо \n' } }).git),
    ).toEqual({ error: 'git diff abc: плохо' });
    expect(
      phasePaths(
        'abc',
        fakeGit({ 'ls-files': { ok: false, err: 'сбой' } }).git,
      ),
    ).toEqual({ error: 'git ls-files: сбой' });
  });
});

describe('covers пакета (контракт)', () => {
  it('у каждого гайда и concept, кроме index.md и шаблонов _*, есть covers', () => {
    const { files } = readDocs(join(import.meta.dir, '..'));
    const without = files
      .filter((f) =>
        /^docs\/(?:guides|concepts)\/(?!index\.md$|_)/.test(f.path),
      )
      .filter((f) => coversOf(f.text).length === 0)
      .map((f) => f.path);
    expect(without).toEqual([]);
  });
});
