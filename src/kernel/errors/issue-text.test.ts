import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { F } from '../fields/fields';
import { IssueText } from './issue-text';

// Текст проблемы валидации у закрытых полей (D-86, D-116): без введённого
// значения и без `expected`, который может раскрыть схему. Сообщения valibot
// не тестируются — берутся как есть из `safeParse`.

const PREFIX = 'Значение не подходит';

/** Все проблемы разбора: сами схемы valibot здесь — вход, а не предмет. */
function issuesOf(schema: v.GenericSchema, value: unknown) {
  const res = v.safeParse(schema, value);
  if (res.success) throw new Error('значение прошло разбор — тест неверен');
  return res.issues;
}

function firstIssue(schema: v.GenericSchema, value: unknown) {
  const [issue] = issuesOf(schema, value);
  if (issue === undefined) throw new Error('проблем нет — тест неверен');
  return issue;
}

/** Текст проблемы по пути: в схеме их несколько. */
function textAt(schema: v.GenericSchema, value: unknown, path: string) {
  const issue = issuesOf(schema, value).find(
    (i) => (v.getDotPath(i) ?? '') === path,
  );
  if (issue === undefined) throw new Error(`проблемы по пути ${path} нет`);
  return { issue, text: IssueText.of(schema, issue) };
}

describe('IssueText.of — закрытое поле: нейтральный текст', () => {
  test('literal: ни значение, ни expected-литерал в текст не идут', () => {
    const Form = v.object({ field: F.secret(v.literal('hunter2')) });
    const { issue, text } = textAt(Form, { field: 'zzz-wrong' }, 'field');
    // Проверка предпосылки: valibot кладёт литерал в expected.
    expect(issue.expected).toContain('hunter2');
    expect(text.startsWith(PREFIX)).toBe(true);
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('zzz-wrong');
  });

  test('received не используется: нет ни полученного значения, ни его длины', () => {
    const Form = v.object({
      field: F.sensitive(v.pipe(v.string(), v.minLength(8))),
    });
    const { issue, text } = textAt(Form, { field: 'abcd' }, 'field');
    expect(issue.received).toBe('4');
    expect(text).not.toContain('abcd');
    expect(text).not.toContain('4');
  });

  test('формат закреплён: безопасный expected — «ожидается …»', () => {
    const Form = v.object({
      pass: F.secret(v.pipe(v.string(), v.minLength(8))),
      name: F.sensitive(v.string()),
    });
    const value = { pass: 'zq-', name: 55501234 };
    expect(textAt(Form, value, 'pass').text).toBe(
      `${PREFIX} (min_length, ожидается >=8)`,
    );
    expect(textAt(Form, value, 'name').text).toBe(
      `${PREFIX} (string, ожидается string)`,
    );
  });

  test('формат закреплён: expected: null — только тип', () => {
    const Form = v.object({ mail: F.secret(v.pipe(v.string(), v.email())) });
    expect(textAt(Form, { mail: 'sEcr3t@' }, 'mail').text).toBe(
      `${PREFIX} (email)`,
    );
  });

  test('небезопасный expected (picklist) в текст не идёт', () => {
    const Form = v.object({ kind: F.sensitive(v.picklist(['alpha', 'beta'])) });
    const { text } = textAt(Form, { kind: 'zzz-wrong' }, 'kind');
    expect(text.startsWith(PREFIX)).toBe(true);
    expect(text).not.toContain('alpha');
    expect(text).not.toContain('zzz-wrong');
  });
});

describe('IssueText.of — открытое поле', () => {
  test('поле без метки — issue.message без изменений', () => {
    const Form = v.object({
      title: v.pipe(v.string(), v.minLength(8)),
      pass: F.secret(v.string()),
    });
    const { issue, text } = textAt(Form, { title: 'abc', pass: 'x' }, 'title');
    expect(text).toBe(issue.message);
  });

  test('схема без меток вообще — issue.message', () => {
    const Form = v.object({ title: v.pipe(v.string(), v.minLength(8)) });
    const issue = firstIssue(Form, { title: 'abc' });
    expect(IssueText.of(Form, issue)).toBe(issue.message);
  });
});

describe('IssueText.of — вложенный объект', () => {
  const Form = v.object({
    profile: v.object({
      phone: F.sensitive(v.pipe(v.string(), v.minLength(8))),
      nick: v.pipe(v.string(), v.minLength(8)),
    }),
  });

  test('метка в profile.phone: нейтрален только phone, соседний nick — как есть', () => {
    const value = { profile: { phone: 'ph0ne', nick: 'nick' } };
    const phone = textAt(Form, value, 'profile.phone');
    const nick = textAt(Form, value, 'profile.nick');
    expect(phone.text.startsWith(PREFIX)).toBe(true);
    expect(phone.text).not.toContain('ph0ne');
    expect(nick.text).toBe(nick.issue.message);
  });

  test('profile помечен целиком: нейтрален весь путь под ним', () => {
    const Closed = v.object({
      profile: F.sensitive(
        v.object({ phone: v.pipe(v.string(), v.minLength(8)) }),
      ),
    });
    const { text } = textAt(
      Closed,
      { profile: { phone: 'ph0ne' } },
      'profile.phone',
    );
    expect(text.startsWith(PREFIX)).toBe(true);
    expect(text).not.toContain('ph0ne');
  });
});

describe('IssueText.of — массив', () => {
  const Form = v.object({
    items: v.array(
      v.object({
        a: F.sensitive(v.pipe(v.string(), v.minLength(8))),
        b: v.pipe(v.string(), v.minLength(8)),
      }),
    ),
  });

  test('items.0.a: метка в элементе — нейтральный текст', () => {
    const { text } = textAt(
      Form,
      { items: [{ a: 'sEcr3t', b: 'long-enough-value' }] },
      'items.0.a',
    );
    expect(text.startsWith(PREFIX)).toBe(true);
    expect(text).not.toContain('sEcr3t');
  });

  test('items.0.b: метка в том же элементе закрывает и соседа (консервативно)', () => {
    const { text } = textAt(
      Form,
      { items: [{ a: 'long-enough-value', b: 'sh0rt' }] },
      'items.0.b',
    );
    expect(text.startsWith(PREFIX)).toBe(true);
    expect(text).not.toContain('sh0rt');
  });

  test('массив без меток — issue.message', () => {
    const Open = v.object({
      items: v.array(v.object({ b: v.pipe(v.string(), v.minLength(8)) })),
    });
    const { issue, text } = textAt(
      Open,
      { items: [{ b: 'sh0rt' }] },
      'items.0.b',
    );
    expect(text).toBe(issue.message);
  });
});

describe('IssueText.of — variant', () => {
  const Form = v.variant('kind', [
    v.object({
      kind: v.literal('a'),
      secret: F.secret(v.pipe(v.string(), v.minLength(8))),
    }),
    v.object({
      kind: v.literal('b'),
      note: v.pipe(v.string(), v.minLength(8)),
    }),
  ]);

  test('метка в одной ветке: ошибка помеченного поля нейтральна', () => {
    const { text } = textAt(Form, { kind: 'a', secret: 'zq-sec' }, 'secret');
    expect(text.startsWith(PREFIX)).toBe(true);
    expect(text).not.toContain('zq-sec');
  });

  test('variant в массиве: ошибка открытой ветки тоже нейтральна (ФР-7)', () => {
    const Answers = v.object({ answers: v.array(Form) });
    const { text } = textAt(
      Answers,
      { answers: [{ kind: 'b', note: 'sh0rt-n' }] },
      'answers.0.note',
    );
    expect(text.startsWith(PREFIX)).toBe(true);
    expect(text).not.toContain('sh0rt-n');
  });
});

describe('IssueText.of — пустой путь', () => {
  test('вход не объект, метка в схеме — нейтральный текст', () => {
    const Form = v.object({ pass: F.secret(v.string()) });
    const issue = firstIssue(Form, 'not-an-object');
    expect(v.getDotPath(issue)).toBeNull();
    const text = IssueText.of(Form, issue);
    expect(text.startsWith(PREFIX)).toBe(true);
    expect(text).not.toContain('not-an-object');
  });

  test('весь вход — закрытая схема: нейтральный текст', () => {
    const Form = F.secret(v.pipe(v.string(), v.minLength(8)));
    const issue = firstIssue(Form, 'zq-sec');
    const text = IssueText.of(Form, issue);
    expect(text.startsWith(PREFIX)).toBe(true);
    expect(text).not.toContain('zq-sec');
  });

  test('меток нет — issue.message', () => {
    const Form = v.pipe(v.string(), v.minLength(8));
    const issue = firstIssue(Form, 'abc');
    expect(IssueText.of(Form, issue)).toBe(issue.message);
  });

  test('ключ Map не строка (getDotPath → null) — как пустой путь', () => {
    const Form = v.map(
      v.object({ id: v.string() }),
      F.sensitive(v.pipe(v.string(), v.minLength(8))),
    );
    const issue = firstIssue(Form, new Map([[{ id: 'k' }, 'zq-sec']]));
    expect(v.getDotPath(issue)).toBeNull();
    const text = IssueText.of(Form, issue);
    expect(text.startsWith(PREFIX)).toBe(true);
    expect(text).not.toContain('zq-sec');
  });
});

describe('IssueText.neutral', () => {
  test('без схемы даёт тот же формат, что и of для закрытого поля', () => {
    const Form = v.object({
      pass: F.secret(v.pipe(v.string(), v.minLength(8))),
    });
    const issue = firstIssue(Form, { pass: 'zq-sec' });
    expect(IssueText.neutral(issue)).toBe(IssueText.of(Form, issue));
    expect(IssueText.neutral(issue)).toBe(
      `${PREFIX} (min_length, ожидается >=8)`,
    );
  });

  test('literal без схемы: expected-литерал и значение не идут в текст', () => {
    const issue = firstIssue(v.literal('hunter2'), 'zzz-wrong');
    const text = IssueText.neutral(issue);
    expect(text.startsWith(PREFIX)).toBe(true);
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('zzz-wrong');
  });
});
