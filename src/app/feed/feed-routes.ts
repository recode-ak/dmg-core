import type { AnyModuleDef } from '#core/domain/contracts/module-def';
import { SecretSchema } from '#core/kernel/schema/secret-schema';
import type { FeedRoute } from './feed.types';

/**
 * Маршруты по имени события; неверное объявление — исключение сборки,
 * начинающееся с `owner`.
 */
export function routesByName(
  owner: string,
  modules: readonly AnyModuleDef[],
  routes: readonly FeedRoute[],
): ReadonlyMap<string, FeedRoute> {
  const refuse = (text: string): never => {
    throw new Error(`${owner}: ${text}`);
  };
  for (const m of modules) {
    if (!m.external) {
      refuse(`модуль ${m.name} — не внешний контракт: нужен external: true`);
    }
  }
  const events = new Set(
    modules.flatMap((m) =>
      m.aggregates.flatMap((a) => Object.values(a.events)),
    ),
  );
  const byName = new Map<string, FeedRoute>();
  for (const route of routes) {
    const { event } = route;
    if (!events.has(event)) refuse(`событие ${event.name} не из modules`);
    if (!event.exposed) refuse(`событие ${event.name} — не exposed`);
    if (byName.has(event.name)) {
      refuse(`событие ${event.name} — два маршрута`);
    }
    if (SecretSchema.of(event.payload)) {
      refuse(`событие ${event.name}: F.secret наружу не отдаётся`);
    }
    byName.set(event.name, route);
  }
  for (const event of events) {
    if (event.exposed && !byName.has(event.name)) {
      refuse(`событие ${event.name} — exposed без маршрута`);
    }
  }
  return byName;
}
