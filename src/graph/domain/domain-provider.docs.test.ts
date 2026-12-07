import { describe, expect, test } from 'bun:test';
import { ExampleAppDef } from '../../testing/example/platform/domain/example.app';
import { DOMAIN_KINDS } from './domain-kinds';
import { DomainProvider } from './domain-provider';

const declared = () =>
  new Map(
    new DomainProvider(ExampleAppDef)
      .docs()
      .map((item) => [item.kind, item.layout ?? 'page']),
  );

describe('DomainProvider.docs(): раскладка видов домена', () => {
  test('модуль, агрегат и UC — страницы', () => {
    const layouts = declared();
    for (const kind of ['module', 'aggregate', 'useCase']) {
      expect(layouts.get(kind), kind).toBe('page');
    }
  });

  test('реакция, задание, правило, событие и ошибка — строки', () => {
    const layouts = declared();
    for (const kind of [
      'eventReaction',
      'job',
      'domainRule',
      'event',
      'error',
    ]) {
      expect(layouts.get(kind), kind).toBe('row');
    }
  });

  test('объявлены только виды домена, без повторов', () => {
    const kinds = new DomainProvider(ExampleAppDef).docs().map((d) => d.kind);
    const own = DOMAIN_KINDS.nodes.map((spec) => spec.kind);
    expect(kinds.filter((kind) => !own.includes(kind))).toEqual([]);
    expect(new Set(kinds).size).toBe(kinds.length);
  });
});
