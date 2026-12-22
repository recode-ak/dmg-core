import { describe, expect, test } from 'bun:test';
import { DocReport } from './doc-report';
import { MarkdownDoc } from './markdown-doc';
import { ProjectEntry } from './project-entry';

/** Текст документа из строк, с переводом строки в конце. */
const md = (...lines: string[]) => `${lines.join('\n')}\n`;

const ENTRY = 'node_modules/dmg-core/docs/product/entry.md';

type Case = {
  /** Текст `AGENTS.md`; нет — файла нет */
  readonly agents?: string;
  /** Корень — репозиторий самого ядра */
  readonly core?: boolean;
  /** Пути на диске; каталог — с `/` на конце */
  readonly disk?: string[];
};

/** Диск продукта с установленным ядром, в котором есть лист входа */
const INSTALLED = ['node_modules/dmg-core/', ENTRY];

/** Нарушения DOC-13 строками «путь[:строка] — суть» */
function check(input: Case): string[] {
  const disk = new Set(input.disk ?? INSTALLED);
  const into = new DocReport();
  new ProjectEntry({
    agents:
      input.agents === undefined
        ? undefined
        : new MarkdownDoc('AGENTS.md', input.agents),
    core: input.core ?? false,
    exists: (path) => disk.has(path),
  }).report(into);
  return into.violations().map((v) => {
    expect(v.rule).toBe('DOC-13');
    return v.message;
  });
}

const NOT_NAMED = `AGENTS.md — вход проекта не ведёт на лист входа: впиши строку маршрута на ${ENTRY} — её форма в разделе «Файл инструкций проекта» листа запуска проекта node_modules/dmg-core/docs/product/processes/launch.md`;

describe('нет файла инструкций', () => {
  test('без AGENTS.md проверка молчит', () => {
    expect(check({})).toEqual([]);
  });
});

describe('лист входа назван', () => {
  test('путём кодом в строке маршрута — молчит', () => {
    expect(
      check({
        agents: md(
          '# Проект',
          '',
          '## Маршрут',
          '',
          `- **Вход** — \`${ENTRY}\`: кто ты.`,
        ),
      }),
    ).toEqual([]);
  });

  test('ссылкой, в том числе с `./` и якорем, — молчит', () => {
    expect(
      check({
        agents: md('# Проект', '', `- [Вход](./${ENTRY}#кто-ты) — начало`),
      }),
    ).toEqual([]);
  });

  test('путём кодом с якорем и пробелами по краям — молчит', () => {
    expect(check({ agents: md(`Вход — \` ${ENTRY}#кто-ты \`.`) })).toEqual([]);
  });

  test('хвост `:строка` у пути кодом и запрос у ссылки отбрасываются — молчит', () => {
    expect(check({ agents: md(`Вход — \`${ENTRY}:12\`.`) })).toEqual([]);
    expect(check({ agents: md(`[Вход](${ENTRY}?plain=1)`) })).toEqual([]);
  });
});

describe('лист входа не назван', () => {
  test('прежний маршрут (вход пакета и менеджер) — нарушение на файл', () => {
    expect(
      check({
        agents: md(
          '# Проект',
          '',
          '- **Знание пакета** — `node_modules/dmg-core/llms.txt`',
          '- **Процесс** — `node_modules/dmg-core/docs/product/manager.md`',
        ),
      }),
    ).toEqual([NOT_NAMED]);
  });

  test('путь только в блоке кода или простым текстом — не считается', () => {
    expect(
      check({
        agents: md(
          '# Проект',
          '',
          '```',
          `- Вход — \`${ENTRY}\``,
          '```',
          '',
          `Вход — ${ENTRY}.`,
        ),
      }),
    ).toEqual([NOT_NAMED]);
  });

  test('путь внутри более длинного пути — не считается', () => {
    expect(
      check({ agents: md(`Вход — \`vendor/${ENTRY}\` и \`${ENTRY}.bak\`.`) }),
    ).toEqual([NOT_NAMED]);
  });
});

describe('лист входа назван, а файла нет', () => {
  test('ядро установлено без листа входа — нарушение со строкой первого упоминания', () => {
    expect(
      check({
        agents: md(
          '# Проект',
          '',
          `- **Вход** — \`${ENTRY}\``,
          '',
          `Ещё раз ссылкой: [лист](${ENTRY}).`,
        ),
        disk: ['node_modules/dmg-core/'],
      }),
    ).toEqual([
      `AGENTS.md:3 — листа входа ${ENTRY} нет в установленном dmg-core: подними пакет до версии с листом входа`,
    ]);
  });

  test('ядро не установлено — существование не проверяется', () => {
    expect(
      check({ agents: md(`- **Вход** — \`${ENTRY}\``), disk: [] }),
    ).toEqual([]);
  });
});

describe('репозиторий ядра', () => {
  const OWN = 'docs/product/entry.md';

  test('свой лист входа ссылкой — молчит', () => {
    expect(
      check({
        agents: md('# dmg-core', '', `- **Вход** — [вход](${OWN})`),
        core: true,
        disk: [OWN],
      }),
    ).toEqual([]);
  });

  test('путь через node_modules своим входом не считается', () => {
    expect(
      check({
        agents: md(`- **Вход** — \`${ENTRY}\``),
        core: true,
        disk: [OWN],
      }),
    ).toEqual([
      `AGENTS.md — вход проекта не ведёт на лист входа: впиши строку маршрута на ${OWN} — её форма в разделе «Файл инструкций проекта» листа запуска проекта docs/product/processes/launch.md`,
    ]);
  });

  test('свой лист входа назван, файла нет — нарушение со строкой', () => {
    expect(
      check({ agents: md(`Вход — \`${OWN}\`.`), core: true, disk: [] }),
    ).toEqual([
      `AGENTS.md:1 — листа входа ${OWN} нет: создай лист или поправь путь`,
    ]);
  });
});
