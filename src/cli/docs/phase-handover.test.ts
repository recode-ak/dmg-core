import { afterEach, describe, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DocReport } from './doc-report';
import { MarkdownDoc } from './markdown-doc';
import { PhaseHandover } from './phase-handover';

/** Текст документа из строк, с переводом строки в конце. */
const md = (...lines: string[]) => `${lines.join('\n')}\n`;

const DIR = 'work/works/2026-12-18-x';

type Work = {
  readonly tasks?: string;
  readonly journal?: string;
  /** Имя файла в `briefs/` → текст */
  readonly briefs?: Record<string, string>;
};

/** Нарушения DOC-16 одной работы строками «путь[:строка] — суть» */
function check(work: Work): string[] {
  const doc = (name: string, text: string | undefined) =>
    text === undefined ? undefined : new MarkdownDoc(`${DIR}/${name}`, text);
  const into = new DocReport();
  new PhaseHandover({
    works: [
      {
        dir: DIR,
        tasks: doc('tasks.md', work.tasks),
        journal: doc('journal.md', work.journal),
        briefs: Object.entries(work.briefs ?? {}).map(
          ([name, text]) => new MarkdownDoc(`${DIR}/briefs/${name}`, text),
        ),
      },
    ],
  }).report(into);
  return into.violations().map((v) => {
    expect(v.rule).toBe('DOC-16');
    return v.message;
  });
}

/** Сдача брифа с обоими пунктами */
const HANDOVER = md(
  '# Бриф',
  '',
  '## 14. Сдача',
  '',
  '**Отступления:** нет.',
  '',
  '**Пробелы:** мутаций нет: документы.',
);

describe('PhaseHandover — фаза заголовком (форма ядра)', () => {
  const tasks = md(
    '# Задачи',
    '',
    '## Ф1 — остановка',
    '- [x] бриф',
    '- [x] гейт фазы, мутации, сдача, коммит',
    '- [x] ревью отдельной комнатой',
  );

  test('сдача брифа с «Отступлениями» и «Пробелами» — нарушений нет', () => {
    expect(check({ tasks, briefs: { '1-stop.md': HANDOVER } })).toEqual([]);
  });

  test('сдача без «Пробелов» — нарушение у строки раздела «Сдача»', () => {
    const brief = md('## Сдача', '', '**Отступления:** нет.');
    const out = check({ tasks, briefs: { '1-stop.md': brief } });
    expect(out).toEqual([
      `${DIR}/briefs/1-stop.md:1 — в сдаче Ф1 нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»`,
    ]);
  });

  test('сдача без «Отступлений» — своё нарушение', () => {
    const brief = md('## Сдача', '', '**Пробелы:** нет.');
    expect(check({ tasks, briefs: { '1-stop.md': brief } })).toEqual([
      `${DIR}/briefs/1-stop.md:1 — в сдаче Ф1 нет пункта «Отступления:» — что отступает от брифа, с причиной, или «нет»`,
    ]);
  });

  test('сдачи нет ни в брифах, ни в журнале — нарушение у строки фазы', () => {
    expect(check({ tasks })).toEqual([
      `${DIR}/tasks.md:3 — фаза Ф1 сдана, сдачи нет: допиши раздел «Сдача» в бриф фазы ${DIR}/briefs/1-<фаза>.md или строку «Сдача Ф1» в журнал ${DIR}/journal.md — с пунктами «Отступления:» и «Пробелы:»`,
    ]);
  });

  test('бриф фазы без раздела «Сдача», журнал молчит — нарушение у брифа', () => {
    const out = check({
      tasks,
      briefs: { '1-stop.md': md('# Бриф', '', '## 1. Цель') },
    });
    expect(out).toEqual([
      `${DIR}/briefs/1-stop.md — фаза Ф1 сдана, в брифе нет раздела «Сдача»: допиши его — с пунктами «Отступления:» и «Пробелы:»`,
    ]);
  });

  test('бриф без «Сдачи», а в журнале «Сдача Ф1» с пунктами — нарушений нет', () => {
    const journal = md(
      '- 2026-12-18 — **Сдача Ф1.** Отступлений нет. Пробелы: нет.',
    );
    expect(
      check({ tasks, journal, briefs: { '1-stop.md': md('# Бриф') } }),
    ).toEqual([]);
  });

  test('заголовок `###` внутри фазы `##` раздела не закрывает', () => {
    const deep = md('## Ф1', '### Шаги', '- [x] сдача', '## Ф2', '- [ ] бриф');
    expect(check({ tasks: deep })).toEqual([
      `${DIR}/tasks.md:1 — фаза Ф1 сдана, сдачи нет: допиши раздел «Сдача» в бриф фазы ${DIR}/briefs/1-<фаза>.md или строку «Сдача Ф1» в журнал ${DIR}/journal.md — с пунктами «Отступления:» и «Пробелы:»`,
    ]);
  });
});

describe('PhaseHandover — когда фаза сдана', () => {
  test('пункт «сдача» отмечен, ревью нет — фаза сдана (проверка до ревью)', () => {
    const tasks = md('## Ф1', '- [x] тесты, сдача', '- [ ] ревью');
    expect(check({ tasks })).toHaveLength(1);
  });

  test('пункт «сдача» не отмечен — фаза не сдана', () => {
    const tasks = md('## Ф1', '- [x] тесты', '- [ ] Сдача', '- [ ] ревью');
    expect(check({ tasks })).toEqual([]);
  });

  test('без пункта «сдача»: все пункты, кроме ревью, отмечены — сдана', () => {
    const tasks = md('## Ф1', '- [x] тесты и код', '- [ ] ревью');
    expect(check({ tasks })).toHaveLength(1);
  });

  test('без пункта «сдача»: неотмеченный пункт — не сдана', () => {
    const tasks = md('## Ф1', '- [ ] тесты и код', '- [ ] ревью');
    expect(check({ tasks })).toEqual([]);
  });

  test('фаза только с пунктом ревью — не сдана', () => {
    expect(check({ tasks: md('## Ф1', '- [x] ревью') })).toEqual([]);
  });

  test('несколько пунктов сдачи (по слоям) — сдана, когда отмечены все', () => {
    const half = md(
      '### Ф1. Пауза',
      '- [x] Домен: бриф → тесты → гейт → сдача → коммит',
      '- [ ] UI: бриф → сторис → гейт → сдача → коммит',
    );
    expect(check({ tasks: half })).toEqual([]);
    expect(check({ tasks: half.replace('[ ]', '[x]') })).toHaveLength(1);
  });

  test('фаза одним пунктом «сдача → ревью» — сдана только отметкой пункта', () => {
    const one = md('- [ ] Ф8 «Правки»: бриф → сдача → коммит → ревью');
    expect(check({ tasks: one })).toEqual([]);
    expect(check({ tasks: one.replace('[ ]', '[x]') })).toHaveLength(1);
  });

  test('«Ревью Ф1 — после сдачи» — пункт ревью: сдача отмечена — фаза сдана (dmg-ui 3dff532)', () => {
    const tasks = md(
      '## Ф1 — комитет',
      '- [x] Сдача Ф1 — `brief-f1.md`, «Сдача»',
      '- [ ] Ревью Ф1 — отдельная комната, после сдачи',
    );
    expect(check({ tasks })).toEqual([
      expect.stringContaining('фаза Ф1 сдана, сдачи нет'),
    ]);
  });

  test('«Ревью Ф1 — после сдачи» отмечен, сдача — нет: фаза не сдана', () => {
    const tasks = md('## Ф1', '- [ ] Сдача Ф1', '- [x] Ревью Ф1 — после сдачи');
    expect(check({ tasks })).toEqual([]);
  });

  test('пункт ревью «после сдачи» — единственный со «сдачей»: правило «все, кроме ревью»', () => {
    const tasks = md('## Ф1', '- [x] тесты и код', '- [ ] Ревью — после сдачи');
    expect(check({ tasks })).toHaveLength(1);
    expect(check({ tasks: tasks.replace('[x]', '[ ]') })).toEqual([]);
  });

  test('«превью» — не ревью: неотмеченный пункт превью держит фазу несданной', () => {
    const tasks = md('## Ф1', '- [x] тесты и код', '- [ ] превью экрана');
    expect(check({ tasks })).toEqual([]);
    expect(check({ tasks: tasks.replace('[ ]', '[x]') })).toHaveLength(1);
  });

  test('«превью» перед «сдачей» — пункт сдачи, а не ревью', () => {
    const tasks = md('## Ф1', '- [ ] превью и сдача', '- [ ] ревью');
    expect(check({ tasks })).toEqual([]);
    expect(
      check({ tasks: tasks.replace('[ ] превью', '[x] превью') }),
    ).toHaveLength(1);
  });
});

describe('PhaseHandover — фаза пунктами и журнал (форма dmg-ui)', () => {
  const tasks = md(
    '- [x] Разбор заявок',
    '- [x] Ф1 — R-61: `e2f72d2`',
    '- [x] Ф1 — ревью (отдельная комната)',
    '- [x] Ф2 — R-69: `9defa8e`',
    '- [x] Ф2 — ревью',
  );

  test('сдача пунктом журнала — только у Ф1; Ф2 без сдачи — нарушение', () => {
    const journal = md(
      '# Журнал',
      '',
      '- 2026-12-18 — **Сдача Ф1.** Сделано по spec. Отступлений от spec нет.',
      '  Пробелы: нет.',
      '- 2026-12-18 — Ф2 (R-69): код `9defa8e`, гейт.',
    );
    expect(check({ tasks, journal })).toEqual([
      `${DIR}/tasks.md:4 — фаза Ф2 сдана, сдачи нет: допиши раздел «Сдача» в бриф фазы ${DIR}/briefs/2-<фаза>.md или строку «Сдача Ф2» в журнал ${DIR}/journal.md — с пунктами «Отступления:» и «Пробелы:»`,
    ]);
  });

  test('пункт журнала кончается на следующем пункте: «Пробелы» соседа не в счёт', () => {
    const journal = md(
      '- **Сдача Ф1.** Отступлений нет.',
      '- **Сдача Ф2.** Отступлений нет. Пробелы: нет.',
    );
    expect(check({ tasks, journal })).toEqual([
      `${DIR}/journal.md:1 — в сдаче Ф1 нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»`,
    ]);
  });

  test('журнал-таблица: сдача — одна строка таблицы', () => {
    const journal = md(
      '| Дата | Шаг | Итог |',
      '|---|---|---|',
      '| 2026-12-18 | Сдача Ф1 | Отступления: нет; Пробелы: нет |',
      '| 2026-12-18 | Сдача Ф2 | Отступления: нет |',
      '| 2026-12-18 | ревью | Пробелы закрыты |',
    );
    expect(check({ tasks, journal })).toEqual([
      `${DIR}/journal.md:4 — в сдаче Ф2 нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»`,
    ]);
  });

  test('«Сдача Ф1+Ф2» — сдача обеих фаз', () => {
    const journal = md('**Сдача Ф1+Ф2.** Отступлений нет. Пробелы: нет.');
    expect(check({ tasks, journal })).toEqual([]);
  });

  test('«Сдача Ф1 и Ф2» и «Сдача Ф1, Ф2» — тоже обеих', () => {
    for (const head of ['Сдача Ф1 и Ф2', 'Сдача Ф1, Ф2']) {
      const journal = md(
        `### ${head}`,
        '',
        'Отступления: нет.',
        'Пробелы: нет.',
      );
      expect(check({ tasks, journal })).toEqual([]);
    }
  });

  test('«Сдача» журнала заголовком — раздел до заголовка не глубже', () => {
    const journal = md(
      '## Сдача Ф1',
      'Отступления: нет.',
      '### Мутации',
      'Пробелы: нет.',
      '## Сдача Ф2',
      'Отступления: нет. Пробелы: нет.',
    );
    expect(check({ tasks, journal })).toEqual([]);
  });

  test('абзац журнала кончается пунктом списка или строкой таблицы', () => {
    for (const next of ['- Пробелы: нет.', '| Пробелы | нет |']) {
      const journal = md(
        'Сдача Ф1. Отступлений нет.',
        next,
        '',
        'Сдача Ф2. Отступлений нет. Пробелы: нет.',
      );
      expect(check({ tasks, journal })).toEqual([
        `${DIR}/journal.md:1 — в сдаче Ф1 нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»`,
      ]);
    }
  });

  test('строчное «сдача Ф<N>» в журнале — не сдача', () => {
    const journal = md(
      '- **Сдача Ф1.** Отступлений нет. Пробелы: нет.',
      '- **Сдача Ф2.** Отступлений нет. Пробелы: нет.',
      '| ревью Ф2 | сдача Ф2 возвращена |',
    );
    expect(check({ tasks, journal })).toEqual([]);
  });

  test('номер без «Ф» после запятой — не фаза: «Сдача Ф1, 2 мутанта»', () => {
    const journal = md(
      '- **Сдача Ф1, 2 мутанта.** Отступлений нет. Пробелы: нет.',
    );
    expect(check({ tasks, journal })).toEqual([
      `${DIR}/tasks.md:4 — фаза Ф2 сдана, сдачи нет: допиши раздел «Сдача» в бриф фазы ${DIR}/briefs/2-<фаза>.md или строку «Сдача Ф2» в журнал ${DIR}/journal.md — с пунктами «Отступления:» и «Пробелы:»`,
    ]);
  });

  test('пункт журнала продолжается после пустой строки строкой с отступом', () => {
    const journal = md(
      '- **Сдача Ф1.** Отступлений нет.',
      '',
      '  Пробелы: нет.',
      '- **Сдача Ф2.** Отступлений нет.',
      '',
      'Пробелы: нет — это уже не пункт.',
    );
    expect(check({ tasks, journal })).toEqual([
      `${DIR}/journal.md:4 — в сдаче Ф2 нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»`,
    ]);
  });

  test('блок кода внутри пункта журнала — не текст сдачи', () => {
    const journal = md(
      '- **Сдача Ф1.** Отступлений нет. Пробелы: нет.',
      '- **Сдача Ф2.** Отступлений нет.',
      '  ```',
      '  Пробелы: нет.',
      '  ```',
    );
    expect(check({ tasks, journal })).toEqual([
      `${DIR}/journal.md:2 — в сдаче Ф2 нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»`,
    ]);
  });

  test('абзац журнала продолжается строкой без маркера', () => {
    const journal = md(
      'Сдача Ф1. Отступлений нет.',
      'Пробелы: нет.',
      '',
      'Сдача Ф2. Отступлений нет. Пробелы: нет.',
    );
    expect(check({ tasks, journal })).toEqual([]);
  });

  test('абзац журнала кончается пустой строкой', () => {
    const journal = md(
      'Сдача Ф1. Отступлений нет.',
      '',
      'Пробелы: нет.',
      '',
      'Сдача Ф2. Отступлений нет. Пробелы: нет.',
    );
    expect(check({ tasks, journal })).toEqual([
      `${DIR}/journal.md:1 — в сдаче Ф1 нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»`,
    ]);
  });
});

describe('PhaseHandover — номера, брифы и слова пунктов', () => {
  const done = (n: number) => md(`## Ф${n}`, '- [x] сдача');

  test('бриф `f10.md` — не сдача Ф1; пункт `Ф10` — не пункт Ф1', () => {
    const tasks = md('- [x] Ф10 — сдача', '## Ф1', '- [ ] сдача');
    expect(check({ tasks, briefs: { 'f10.md': HANDOVER } })).toEqual([]);
    expect(check({ tasks: done(1), briefs: { 'f10.md': HANDOVER } })).toEqual([
      `${DIR}/tasks.md:1 — фаза Ф1 сдана, сдачи нет: допиши раздел «Сдача» в бриф фазы ${DIR}/briefs/1-<фаза>.md или строку «Сдача Ф1» в журнал ${DIR}/journal.md — с пунктами «Отступления:» и «Пробелы:»`,
    ]);
  });

  test('брифы `f1-domain.md`, `f1-ui.md`, `F1.md`, `1-stop.md` — брифы Ф1, каждый проверен', () => {
    const bare = md('## Сдача', 'Отступления: нет.');
    const out = check({
      tasks: done(1),
      briefs: {
        'f1-domain.md': HANDOVER,
        'f1-ui.md': bare,
        'F1.md': HANDOVER,
        '1-stop.md': HANDOVER,
        'f2.md': bare,
      },
    });
    expect(out).toEqual([
      `${DIR}/briefs/f1-ui.md:1 — в сдаче Ф1 нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»`,
    ]);
  });

  test('фазы с буквой: «Ф2а» и «Ф2б» — разные фазы, бриф `f2a.md` — сдача «Ф2а»', () => {
    const tasks = md(
      '- [x] Ф2а — бриф, тесты и код, мутации, сдача',
      '- [ ] Ф2а — ревью',
      '- [ ] Ф2б — бриф, тесты и код, мутации, сдача',
    );
    expect(
      check({ tasks, briefs: { 'f2a.md': HANDOVER, 'f2b.md': md('# Бриф') } }),
    ).toEqual([]);
    expect(check({ tasks, briefs: { 'f2b.md': HANDOVER } })).toEqual([
      `${DIR}/tasks.md:1 — фаза Ф2а сдана, сдачи нет: допиши раздел «Сдача» в бриф фазы ${DIR}/briefs/2a-<фаза>.md или строку «Сдача Ф2а» в журнал ${DIR}/journal.md — с пунктами «Отступления:» и «Пробелы:»`,
    ]);
    const journal = md('- **Сдача Ф2а.** Отступлений нет.');
    expect(check({ tasks, journal })).toEqual([
      `${DIR}/journal.md:1 — в сдаче Ф2а нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»`,
    ]);
  });

  test('буквы фаз б–е — латиницей в имени брифа', () => {
    const pairs = [
      ['б', 'b'],
      ['в', 'v'],
      ['г', 'g'],
      ['д', 'd'],
      ['е', 'e'],
    ];
    for (const [cyr, lat] of pairs) {
      const tasks = md(`- [x] Ф3${cyr} — сдача`);
      const briefs = { [`f3${lat}.md`]: HANDOVER };
      expect(check({ tasks, briefs })).toEqual([]);
    }
  });

  test('раздел «Сдача» кончается заголовком того же уровня', () => {
    const brief = md(
      '## Сдача',
      'Отступления: нет.',
      '## 15. Хвосты',
      'Пробелы: нет.',
    );
    expect(check({ tasks: done(1), briefs: { 'f1.md': brief } })).toEqual([
      `${DIR}/briefs/f1.md:1 — в сдаче Ф1 нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»`,
    ]);
  });

  test('раздел фазы кончается заголовком того же уровня: флажки после него — не её', () => {
    const tasks = md('## Ф1', '- [x] тесты', '## Приёмка', '- [ ] гейт');
    expect(check({ tasks })).toHaveLength(1);
  });

  test('несколько разделов «Сдача» в брифе — каждый проверен', () => {
    const brief = md(
      '## Сдача',
      'Отступления: нет. Пробелы: нет.',
      '## Сдача добавки',
      'Отступления: нет.',
    );
    expect(check({ tasks: done(1), briefs: { 'f1.md': brief } })).toEqual([
      `${DIR}/briefs/f1.md:3 — в сдаче Ф1 нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»`,
    ]);
  });

  test('слово пункта — с заглавной и не внутри слова', () => {
    const brief = (...lines: string[]) =>
      check({ tasks: done(1), briefs: { 'f1.md': md('## Сдача', ...lines) } });
    expect(brief('### Отступления', 'нет', '### Пробелы', 'нет')).toEqual([]);
    expect(brief('Сделано. Отступление ритма. Пробелы закрыты.')).toEqual([]);
    expect(brief('- **Отступления:** нет', '- **Пробелы:** нет')).toEqual([]);
    expect(
      brief('- отступлений нет', '- Мутации: пробелов тестов нет'),
    ).toHaveLength(2);
    expect(brief('НеОтступления и НеПробелы')).toHaveLength(2);
  });

  test('«Сдача» и пункты в блоке кода — не в счёт', () => {
    const journal = md(
      '```',
      'Сдача Ф1. Отступлений нет. Пробелы: нет.',
      '```',
    );
    expect(check({ tasks: done(1), journal })).toHaveLength(1);
    const brief = md(
      '## Сдача',
      '```',
      'Отступления: нет. Пробелы: нет.',
      '```',
    );
    expect(check({ tasks: done(1), briefs: { 'f1.md': brief } })).toHaveLength(
      2,
    );
  });

  test('флажок и заголовок фазы в блоке кода — не фаза', () => {
    expect(check({ tasks: md('```', '## Ф1', '- [x] сдача', '```') })).toEqual(
      [],
    );
  });

  test('работа без `tasks.md` — не проверяется', () => {
    expect(check({ journal: md('Сдача Ф1.') })).toEqual([]);
  });
});

describe('PhaseHandover.read — работы раздела «В работе»', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true });
  });

  function project(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'phase-handover-'));
    roots.push(root);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return root;
  }

  const read = (root: string) => (path: string) => {
    try {
      return new MarkdownDoc(path, readFileSync(join(root, path), 'utf8'));
    } catch {
      return undefined;
    }
  };

  const report = (root: string) => {
    const into = new DocReport();
    PhaseHandover.read(root, read(root)).report(into);
    return into.violations().map((v) => v.message);
  };

  const undone = md('## Ф1', '- [x] сдача');

  test('проверяется работа «В работе»; «Ждёт выпуска» — нет', () => {
    const root = project({
      'work/index.md': md(
        '# Работы',
        '## В работе',
        '| [a](./works/2026-01-01-a/spec.md) | … |',
        '## Ждёт выпуска',
        '| [b](./works/2026-01-01-b/summary.md) | … |',
      ),
      'work/works/2026-01-01-a/tasks.md': undone,
      'work/works/2026-01-01-b/tasks.md': undone,
    });
    expect(report(root)).toEqual([
      'work/works/2026-01-01-a/tasks.md:1 — фаза Ф1 сдана, сдачи нет: допиши раздел «Сдача» в бриф фазы work/works/2026-01-01-a/briefs/1-<фаза>.md или строку «Сдача Ф1» в журнал work/works/2026-01-01-a/journal.md — с пунктами «Отступления:» и «Пробелы:»',
    ]);
  });

  test('брифы и журнал читаются с диска; работа названа дважды — одна проверка', () => {
    const root = project({
      'work/index.md': md(
        '## В работе',
        '- [a](./works/2026-01-01-a/spec.md), [план](works/2026-01-01-a/plan.md)',
      ),
      'work/works/2026-01-01-a/tasks.md': md(
        '## Ф1',
        '- [x] сдача',
        '## Ф2',
        '- [x] сдача',
      ),
      'work/works/2026-01-01-a/briefs/1-x.md': HANDOVER,
      'work/works/2026-01-01-a/journal.md': md(
        '- **Сдача Ф2.** Отступлений нет.',
      ),
    });
    expect(report(root)).toEqual([
      'work/works/2026-01-01-a/journal.md:1 — в сдаче Ф2 нет пункта «Пробелы:» — выжившие мутанты по делу и чем закрыты, или «мутаций нет: <причина>»',
    ]);
  });

  test('ссылка «В работе» на карту или мимо `work/works/` — не работа', () => {
    const root = project({
      'work/index.md': md(
        '## В работе',
        '- [карта](./maps/m.md)',
        '- [x](../docs/x.md)',
      ),
      'work/maps/m.md': undone,
    });
    expect(report(root)).toEqual([]);
  });

  test('нет `work/index.md` — молчит; нет `tasks.md` у работы — молчит', () => {
    expect(
      report(project({ 'work/works/2026-01-01-a/tasks.md': undone })),
    ).toEqual([]);
    const root = project({
      'work/index.md': md('## В работе', '- [a](./works/2026-01-01-a/work.md)'),
      'work/works/2026-01-01-a/work.md': md('# Малая работа'),
    });
    expect(report(root)).toEqual([]);
  });
});
