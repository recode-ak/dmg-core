import { describe, expect, test } from 'bun:test';
import {
  at,
  blockOf,
  cellsOf,
  linkTo,
  page,
  rowWith,
  shopFiles,
  shopFilesWith,
  TreeLinks,
} from './docs.test-kit';

const TODO = 'example/todo';
const USERS = 'example/users';

const TODO_EVENTS = [
  'archived',
  'assigned',
  'completed',
  'created',
  'unassigned',
].map((name) => `${TODO}/task/${name}`);

const TODO_ERRORS = [
  'TASK_ALREADY_DONE',
  'TASK_ARCHIVED',
  'TASK_ASSIGNEE_INACTIVE',
  'TASK_NOT_ASSIGNABLE',
  'TASK_NOT_FOUND',
].map((code) => `${TODO}/task/${code}`);

const CATALOG = /(^|\/)(events|errors)\.md$/;

const tableRows = (text: string): string[] =>
  text.split('\n').filter((line) => line.startsWith('| <a id='));

describe('DocsCatalog: каталоги событий и ошибок — файл на модуль', () => {
  test('файлы каталогов — только у модулей с узлами вида, корневых нет', () => {
    const paths = [...shopFiles().keys()].filter((path) => CATALOG.test(path));
    expect(paths.sort()).toEqual([
      `${TODO}/errors.md`,
      `${TODO}/events.md`,
      `${USERS}/errors.md`,
      `${USERS}/events.md`,
    ]);
  });

  test('строка события и ошибки — только в файле своего модуля и вида', () => {
    const files = shopFiles();
    const events = page(files, `${TODO}/events.md`);
    const errors = page(files, `${TODO}/errors.md`);
    expect(tableRows(events)).toHaveLength(5);
    expect(tableRows(errors)).toHaveLength(6);
    for (const id of TODO_EVENTS) {
      expect(events).toContain(TreeLinks.rowAnchor(TODO, id));
      expect(errors).not.toContain(TreeLinks.rowAnchor(TODO, id));
    }
    for (const id of TODO_ERRORS) {
      expect(errors).toContain(TreeLinks.rowAnchor(TODO, id));
      expect(events).not.toContain(TreeLinks.rowAnchor(TODO, id));
    }
    expect(events).not.toContain('user/removed');
    expect(errors).not.toContain('USER_NOT_FOUND');
    const users = page(files, `${USERS}/events.md`);
    expect(tableRows(users)).toHaveLength(1);
    expect(users).toContain(
      TreeLinks.rowAnchor(USERS, `${USERS}/user/removed`),
    );
    expect(users).not.toContain('task/created');
    expect(tableRows(page(files, `${USERS}/errors.md`))).toHaveLength(2);
  });

  test('страницы модуля и агрегата строк событий и ошибок не несут', () => {
    const files = shopFiles();
    const rows = [...TODO_EVENTS, ...TODO_ERRORS].map((id) =>
      TreeLinks.rowAnchor(TODO, id),
    );
    const elsewhere = [...files]
      .filter(([path]) => !CATALOG.test(path))
      .filter(([, text]) => rows.some((row) => text.includes(row)));
    expect(elsewhere.map(([path]) => path)).toEqual([]);
  });

  test('строка события: имя, описание, поля payload с описаниями, кто эмитит', () => {
    const row = rowWith(
      page(shopFiles(), `${TODO}/events.md`),
      TreeLinks.rowAnchor(TODO, `${TODO}/task/created`),
    );
    expect(row).toContain('todo.task.created');
    expect(row).toContain('Пользователь добавил задачу в свой список.');
    expect(row).toContain(
      'payload: { taskId: string (uuid) — Идентификатор задачи; ownerId: string (uuid) — Идентификатор владельца; title: string — Название задачи }',
    );
    expect(row).toMatch(linkTo('createTask.md'));
  });

  test('описания полей — только в каталогах: строка таблицы страницы схему без описаний', () => {
    const files = shopFilesWith({
      extraNodes: [
        {
          kind: 'tag',
          id: 'shop/food/probe',
          label: 'Проба',
          description: 'Метка со схемой.',
          props: {
            schema: {
              type: 'object',
              properties: {
                origin: { type: 'string', description: 'Происхождение' },
              },
            },
          },
        },
      ],
    });
    const row = rowWith(page(files, 'shop/food/index.md'), 'Метка со схемой.');
    expect(row).toContain('origin: string');
    expect(row).not.toContain('Происхождение');
  });

  test('подписчик: строка события ссылается на реакцию на странице модуля-подписчика', () => {
    const files = shopFiles();
    const row = rowWith(
      page(files, `${USERS}/events.md`),
      TreeLinks.rowAnchor(USERS, `${USERS}/user/removed`),
    );
    expect(row).toMatch(linkTo('../todo/index.md#releaseRemovedUserTasks'));
    expect(page(files, `${TODO}/index.md`)).toContain(
      TreeLinks.rowAnchor(TODO, `${TODO}/releaseRemovedUserTasks`),
    );
  });

  test('строка ошибки: код, kind, описание, поля payload с описаниями, кто бросает', () => {
    const row = rowWith(
      page(shopFiles(), `${TODO}/errors.md`),
      TreeLinks.rowAnchor(TODO, `${TODO}/task/TASK_NOT_FOUND`),
    );
    expect(row).toContain('TASK_NOT_FOUND');
    expect(row).toContain('not_found');
    expect(row).toContain('Задачи с таким идентификатором нет.');
    expect(row).toContain('taskId: string (uuid) — Идентификатор задачи');
    expect(row).toMatch(linkTo('getTask.md'));
  });

  test('строка каталога: в колонке «Узел» якорь короткий, полный id виден кодом', () => {
    const files = shopFiles();
    const event = rowWith(
      page(files, `${TODO}/events.md`),
      TreeLinks.rowAnchor(TODO, `${TODO}/task/created`),
    );
    expect(cellsOf(event)[0]).toBe(
      `${TreeLinks.rowAnchor(TODO, `${TODO}/task/created`)}Задача создана \`${TODO}/task/created\``,
    );
    const error = rowWith(
      page(files, `${TODO}/errors.md`),
      TreeLinks.rowAnchor(TODO, `${TODO}/task/TASK_NOT_FOUND`),
    );
    expect(cellsOf(error)[0]).toBe(
      `${TreeLinks.rowAnchor(TODO, `${TODO}/task/TASK_NOT_FOUND`)}Задача не найдена \`${TODO}/task/TASK_NOT_FOUND\``,
    );
  });
});

describe('DocsCatalog: страницы и оглавление ссылаются на каталоги', () => {
  test('модуль: «Состав» — ссылка на файл модуля и счётчик; агрегат — на тот же файл со счётчиком агрегата', () => {
    const files = shopFiles();
    const todo = page(files, `${TODO}/index.md`);
    expect(cellsOf(rowWith(todo, '[Событие](events.md)'))[1]).toBe('5');
    // у todo шесть ошибок: TODO_ERRORS выше — выборка, без TASK_TOO_MANY_OPEN
    expect(cellsOf(rowWith(todo, '[Ошибка](errors.md)'))[1]).toBe('6');
    const users = page(files, `${USERS}/index.md`);
    expect(cellsOf(rowWith(users, '[Событие](events.md)'))[1]).toBe('1');
    expect(cellsOf(rowWith(users, '[Ошибка](errors.md)'))[1]).toBe('2');
    const task = page(files, `${TODO}/task.md`);
    expect(cellsOf(rowWith(task, '[Событие](events.md)'))[1]).toBe('5');
    expect(cellsOf(rowWith(task, '[Ошибка](errors.md)'))[1]).toBe('6');
  });

  test('корень: «Состав» называет вид каталога без ссылки', () => {
    const index = page(shopFiles(), 'index.md');
    expect(index).not.toContain('[Событие](');
    expect(index).not.toContain('[Ошибка](');
    expect(index).toMatch(/^\| Событие \| 6 \|$/m);
  });

  test('модуль без узлов вида: файла и ссылки в «Составе» нет', () => {
    const files = shopFiles();
    for (const path of [
      'shop/food/index.md',
      'depot/stock/index.md',
      'annex/inbox/index.md',
    ]) {
      expect(page(files, path), path).not.toMatch(/events\.md|errors\.md/);
    }
  });

  test('оглавление «Каталоги» — раздел секции корня example: таблица по модулям со ссылками и счётчиками', () => {
    const index = page(shopFiles(), 'index.md');
    const headings = index.split('\n').filter((l) => l === '### Каталоги');
    expect(headings).toHaveLength(1);
    const start = at(index, '### Каталоги');
    expect(start).toBeGreaterThan(at(index, '<a id="example"></a>'));
    expect(start).toBeLessThan(at(index, '<a id="shop"></a>'));
    expect(start).toBeGreaterThan(at(index, '### Модуль'));
    const block = blockOf(index, '### Каталоги');
    const todo = cellsOf(rowWith(block, `${TODO}/index.md`));
    const users = cellsOf(rowWith(block, `${USERS}/index.md`));
    expect(todo[0]).toMatch(linkTo(`${TODO}/index.md`));
    expect(todo[1]).toBe(
      `[events.md](${TODO}/events.md) 5 · [errors.md](${TODO}/errors.md) 6`,
    );
    expect(users[1]).toBe(
      `[events.md](${USERS}/events.md) 1 · [errors.md](${USERS}/errors.md) 2`,
    );
    expect(at(block, `${TODO}/index.md`)).toBeLessThan(
      at(block, `${USERS}/index.md`),
    );
  });

  test('строки «Каталоги: [events.md]» вверху index.md больше нет', () => {
    expect(page(shopFiles(), 'index.md')).not.toContain('Каталоги: ');
  });
});

describe('DocsCatalog: заголовок и легенда файла', () => {
  test('заголовок — вид и ссылка назад на страницу модуля', () => {
    const files = shopFiles();
    const lines = (path: string) => page(files, path).split('\n');
    expect(lines(`${TODO}/events.md`)[2]).toBe(
      '# События — [Задачи](index.md)',
    );
    expect(lines(`${TODO}/errors.md`)[2]).toBe('# Ошибки — [Задачи](index.md)');
    expect(lines(`${USERS}/events.md`)[2]).toBe(
      '# События — [Пользователи](index.md)',
    );
    expect(files.has(`${TODO}/index.md`)).toBe(true);
    expect(files.has(`${USERS}/index.md`)).toBe(true);
  });

  test('легенда: в errors.md один абзац между заголовком и таблицей, в events.md её нет', () => {
    const files = shopFiles();
    for (const unit of [TODO, USERS]) {
      const lines = page(files, `${unit}/errors.md`).split('\n');
      const before = lines
        .slice(
          3,
          lines.findIndex((line) => line.startsWith('|')),
        )
        .join('\n')
        .trim();
      expect(before.split(/\n\s*\n/), unit).toHaveLength(1);
      expect(before).toContain('Перехватывает ошибку');
      expect(before).toContain('текст ошибки');
      expect(before).toContain('доступност');
      const events = page(files, `${unit}/events.md`).split('\n');
      expect(events[3]).toBe('');
      expect(events[4]?.startsWith('|')).toBe(true);
    }
  });

  test('легенда — только в файлах ошибок', () => {
    const withLegend = [...shopFiles()]
      .filter(([, text]) => text.includes('доступност'))
      .map(([path]) => path);
    expect(withLegend.sort()).toEqual([
      `${TODO}/errors.md`,
      `${USERS}/errors.md`,
    ]);
  });
});

describe('DocsCatalog: узлы домена, не событие и не ошибка', () => {
  test('реакция и задание — строки на модуле, правило — на агрегате, якоря короткие', () => {
    const files = shopFiles();
    const todo = page(files, `${TODO}/index.md`);
    expect(todo).toContain(
      TreeLinks.rowAnchor(TODO, `${TODO}/releaseRemovedUserTasks`),
    );
    expect(todo).toContain(
      TreeLinks.rowAnchor(TODO, `${TODO}/archiveDoneTasks`),
    );
    expect(page(files, `${TODO}/task.md`)).toContain(
      TreeLinks.rowAnchor(`${TODO}/task`, `${TODO}/task/assigneeActive`),
    );
  });

  test('ER, Job и правило: полный id виден кодом в колонке «Узел»', () => {
    const files = shopFiles();
    const er = rowWith(
      page(files, `${TODO}/index.md`),
      'releaseRemovedUserTasks',
    );
    expect(cellsOf(er)[0]).toContain(`\`${TODO}/releaseRemovedUserTasks\``);
    const rule = rowWith(page(files, `${TODO}/task.md`), 'assigneeActive');
    expect(cellsOf(rule)[0]).toContain(`\`${TODO}/task/assigneeActive\``);
  });
});
