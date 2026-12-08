import { describe, expect, test } from 'bun:test';
import { at, lineWith, orderPage, page, shopFiles } from './docs.test-kit';

/** Правило политики — одна строка списка свойств; тексты отказов листьев `anyOf` не пишутся. */
describe('StateDocs: policy одной строкой', () => {
  const policyLine = (path: string) =>
    lineWith(page(shopFiles(), path), '`policy`');

  test('allOf с вложенным anyOf: вложенное в скобках, отказы через «; »', () => {
    expect(policyLine('example/todo/completeTasks.md')).toBe(
      '- `policy`: `hasTasks` — Набор задач не пуст и (`canManageAll` — Владелец всех задач или администратор: `ownsAll` — Владелец всех задач или `hasRole:admin` — Роль admin); отказ: «Пустым набором задач управлять нельзя.»; «Управлять набором задач может владелец каждой из них или администратор.»',
    );
  });

  test('строка стоит после скаляров и перед схемами', () => {
    const text = page(shopFiles(), 'example/todo/assignTask.md');
    expect(at(text, '- `callers`: user')).toBeLessThan(at(text, '- `policy`:'));
    expect(at(text, '- `policy`:')).toBeLessThan(at(text, '### `input`'));
  });

  test('форма значения решает, а не имя ключа', () => {
    const text = orderPage({ guard: { dmg: 'rule', op: 'allowAll' } });
    expect(text).toMatch(/^- `guard`: без ограничений$/m);
    expect(text).not.toContain('"dmg"');
  });

  test('значение с dmg и op не по форме — запасной блок JSON, исключения нет', () => {
    const text = orderPage({ policy: { dmg: 'rule', op: 'bogus' } });
    expect(text).toContain('```json');
    expect(text).toContain('"bogus"');
    expect(text).not.toMatch(/^- `policy`:/m);
  });
});
