import { describe, expect, test } from 'bun:test';
import {
  anchor,
  at,
  lineWith,
  linkTo,
  page,
  rowWith,
  shopFiles,
} from './docs.test-kit';

const TODO_EVENTS = [
  'archived',
  'assigned',
  'completed',
  'created',
  'unassigned',
].map((name) => `example/todo/task/${name}`);

const TODO_ERRORS = [
  'TASK_ALREADY_DONE',
  'TASK_ARCHIVED',
  'TASK_ASSIGNEE_INACTIVE',
  'TASK_NOT_ASSIGNABLE',
  'TASK_NOT_FOUND',
].map((code) => `example/todo/task/${code}`);

describe('DocsCatalog: сквозные каталоги событий и ошибок', () => {
  test('события и ошибки живут только в своих каталогах: якорь по id в одном файле', () => {
    const files = shopFiles();
    const events = page(files, 'events.md');
    const errors = page(files, 'errors.md');
    for (const id of [...TODO_EVENTS, 'example/users/user/removed']) {
      expect(events).toContain(anchor(id));
      expect(errors).not.toContain(anchor(id));
    }
    for (const id of [...TODO_ERRORS, 'example/users/user/USER_NOT_FOUND']) {
      expect(errors).toContain(anchor(id));
      expect(events).not.toContain(anchor(id));
    }
    const elsewhere = [...files]
      .filter(([path]) => path !== 'events.md' && path !== 'errors.md')
      .filter(([, text]) =>
        [...TODO_EVENTS, ...TODO_ERRORS].some((id) =>
          text.includes(anchor(id)),
        ),
      );
    expect(elsewhere.map(([path]) => path)).toEqual([]);
  });

  test('секции по модулям: единица на глубине 2, по id', () => {
    const events = page(shopFiles(), 'events.md');
    const todo = at(events, anchor('example/todo/task/created'));
    const users = at(events, anchor('example/users/user/removed'));
    expect(todo).toBeLessThan(users);
    const between = events.slice(todo, users);
    expect(between).toMatch(/^#{2,} /m);
  });

  test('строка события: имя из props.name, описание, поля payload, кто эмитит', () => {
    const row = rowWith(
      page(shopFiles(), 'events.md'),
      anchor('example/todo/task/created'),
    );
    expect(row).toContain('todo.task.created');
    expect(row).toContain('Пользователь добавил задачу в свой список.');
    expect(row).toContain('ownerId');
    expect(row).toMatch(linkTo('example/todo/createTask.md'));
  });

  test('строка события: кто слушает — ссылка на строку реакции', () => {
    const row = rowWith(
      page(shopFiles(), 'events.md'),
      anchor('example/users/user/removed'),
    );
    expect(row).toMatch(
      linkTo('example/todo/index.md#example/todo/releaseRemovedUserTasks'),
    );
  });

  test('строка ошибки: код, kind, описание, поля payload, кто бросает', () => {
    const row = rowWith(
      page(shopFiles(), 'errors.md'),
      anchor('example/todo/task/TASK_NOT_FOUND'),
    );
    expect(row).toContain('TASK_NOT_FOUND');
    expect(row).toContain('not_found');
    expect(row).toContain('Задачи с таким идентификатором нет.');
    expect(row).toContain('taskId');
    expect(row).toMatch(linkTo('example/todo/getTask.md'));
  });

  test('страница модуля даёт счётчик и ссылку на каталог, а не строки', () => {
    const files = shopFiles();
    const todo = page(files, 'example/todo/index.md');
    expect(lineWith(todo, '../../events.md')).toMatch(/\b5\b/);
    // у todo шесть ошибок: TODO_ERRORS выше — выборка, без TASK_TOO_MANY_OPEN
    expect(lineWith(todo, '../../errors.md')).toMatch(/\b6\b/);
    const users = page(files, 'example/users/index.md');
    expect(lineWith(users, '../../events.md')).toMatch(/\b1\b/);
    expect(lineWith(users, '../../errors.md')).toMatch(/\b2\b/);
    expect(todo).not.toContain(anchor('example/todo/task/created'));
  });

  test('строки домена, не событие и не ошибка: реакция и задание — на модуле, правило — на агрегате', () => {
    const files = shopFiles();
    const todo = page(files, 'example/todo/index.md');
    expect(todo).toContain(anchor('example/todo/releaseRemovedUserTasks'));
    expect(todo).toContain(anchor('example/todo/archiveDoneTasks'));
    expect(page(files, 'example/todo/task.md')).toContain(
      anchor('example/todo/task/assigneeActive'),
    );
  });
});
