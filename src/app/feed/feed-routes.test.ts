import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { EventDef } from '#core/domain/events/event-def';
import { F } from '#core/kernel/fields/fields';
import { TodoModuleDef } from '#core/testing/example/platform/domain/todo/index';
import { moduleOf } from '../sqlite/sqlite-store.test-kit';
import { routesByName } from './feed-routes';
import { route } from './route';

// Прочие отказы объявления разобраны в sqlite-store.test.ts; здесь — чьё имя в
// начале текста, вложенный секрет и типы маршрута.
const event = <P extends v.GenericSchema>(payload: P, exposed = true) => ({
  label: 'Событие',
  description: 'Событие доски.',
  exposed,
  payload,
});

const password = () => F.secret(F.string('пароль'));

/** Маршрут всем на единственное событие договора с такими полями. */
const declared = (payload: v.GenericSchema) => {
  const events = EventDef.define('board.card', { keyed: event(payload) });
  const { module } = moduleOf(events, true);
  return () => routesByName('Кто', [module], [route(events.keyed, 'all')]);
};

describe('routesByName', () => {
  test('отказ начинается с имени того, кто объявляет', () => {
    expect(() => routesByName('Кто', [TodoModuleDef], [])).toThrow(
      /^Кто: модуль todo — не внешний контракт/,
    );
  });

  test.each([
    ['в поле', v.object({ password: password() })],
    [
      'вложенный',
      v.object({ keys: v.array(v.object({ password: password() })) }),
    ],
    ['под lazy', v.object({ key: v.lazy(() => password()) })],
  ])('F.secret %s', (_, payload) => {
    expect(declared(payload)).toThrow(
      /^Кто: событие board\.card\.keyed: F\.secret наружу не отдаётся$/,
    );
  });

  test('без маршрутов и без exposed — законно', () => {
    const events = EventDef.define('board.card', {
      touched: event(v.object({}), false),
    });
    const { module } = moduleOf(events, true);

    expect(() => routesByName('Кто', [module], [])).not.toThrow();
  });

  test('опечатка в поле маршрута не собирается', () => {
    const events = EventDef.define('board.card', {
      added: event(v.object({ owner: F.string('чей') })),
    });
    // @ts-expect-error — поля `ovner` у события нет
    route(events.added, ({ payload }) => ({ app: payload.ovner }));
  });
});
