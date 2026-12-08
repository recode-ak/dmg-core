import { describe, expect, test } from 'bun:test';
import type { NormalizedRule } from '../../domain/policy/rule.types';
import { PolicyText } from './policy-text';

const leaf = (
  name: string,
  label: string,
  denyMessage: string,
): NormalizedRule => ({
  dmg: 'rule',
  op: 'rule',
  name,
  label,
  denyMessage,
});

const isOwner = leaf('isOwner', 'Владелец задачи', 'Только владелец.');
const isAdmin = leaf('hasRole:admin', 'Роль admin', 'Нужна роль admin.');
const hasTasks = leaf('hasTasks', 'Набор не пуст', 'Набор пуст.');

const anyOf: NormalizedRule = {
  dmg: 'rule',
  op: 'anyOf',
  name: 'canManage',
  label: 'Владелец или администратор',
  denyMessage: 'Управлять может владелец или администратор.',
  rules: [isOwner, isAdmin],
};

const line = (value: unknown) => PolicyText.from(value)?.line();

describe('PolicyText.from: форма значения', () => {
  test('все четыре вида правила распознаются', () => {
    expect(PolicyText.from({ dmg: 'rule', op: 'allowAll' })).toBeDefined();
    expect(PolicyText.from(isOwner)).toBeDefined();
    expect(PolicyText.from(anyOf)).toBeDefined();
    expect(
      PolicyText.from({ dmg: 'rule', op: 'allOf', rules: [hasTasks, anyOf] }),
    ).toBeDefined();
  });

  test.each([
    ['не объект', 'allowAll'],
    ['null', null],
    ['массив', [{ dmg: 'rule', op: 'allowAll' }]],
    ['нет dmg', { op: 'allowAll' }],
    ['чужой dmg', { dmg: 'other', op: 'allowAll' }],
    ['op не из четырёх', { dmg: 'rule', op: 'maybe' }],
    ['нет op', { dmg: 'rule' }],
    ['у правила нет текстов', { dmg: 'rule', op: 'rule', name: 'x' }],
    ['в rules — не правило', { ...anyOf, rules: [isOwner, 5] }],
    ['пустой anyOf', { ...anyOf, rules: [] }],
    ['пустой allOf', { dmg: 'rule', op: 'allOf', rules: [] }],
  ])('не распознаётся: %s', (_name, value) => {
    expect(PolicyText.from(value)).toBeUndefined();
  });
});

describe('PolicyText.line: строка значения policy', () => {
  test('allowAll — «без ограничений», слова «отказ» нет', () => {
    expect(line({ dmg: 'rule', op: 'allowAll' })).toBe('без ограничений');
  });

  test('rule — имя, подпись и отказ', () => {
    expect(line(isOwner)).toBe(
      '`isOwner` — Владелец задачи; отказ: «Только владелец.»',
    );
  });

  test('anyOf — своя подпись и свой отказ, операнды через «или»; отказов листьев нет', () => {
    expect(line(anyOf)).toBe(
      '`canManage` — Владелец или администратор: `isOwner` — Владелец задачи или `hasRole:admin` — Роль admin; отказ: «Управлять может владелец или администратор.»',
    );
  });

  test('allOf — операнды через «и», отказы операндов через «; »', () => {
    expect(line({ dmg: 'rule', op: 'allOf', rules: [hasTasks, isAdmin] })).toBe(
      '`hasTasks` — Набор не пуст и `hasRole:admin` — Роль admin; отказ: «Набор пуст.»; «Нужна роль admin.»',
    );
  });

  test('вложенный anyOf в allOf — в скобках, его отказ — отказ операнда allOf', () => {
    expect(line({ dmg: 'rule', op: 'allOf', rules: [hasTasks, anyOf] })).toBe(
      '`hasTasks` — Набор не пуст и (`canManage` — Владелец или администратор: `isOwner` — Владелец задачи или `hasRole:admin` — Роль admin); отказ: «Набор пуст.»; «Управлять может владелец или администратор.»',
    );
  });

  test('перевод строки в тексте — <br>, строка одна', () => {
    const text = line(leaf('multi', 'Первая\nвторая', 'Отказ\nв две строки'));
    expect(text).not.toContain('\n');
    expect(text).toContain('Первая<br>вторая');
    expect(text).toContain('«Отказ<br>в две строки»');
  });
});
