import type { MapApp, MapPart, SystemMap } from '../system/system-map.types';
import { search } from './graph/search';
import { appKey, partKey } from './system-box';

/** Часть карты вместе с тем, чья она. */
export interface PlacedPart {
  readonly app: MapApp;
  readonly part: MapPart;
  /** Раздел экранов, а не модуль. */
  readonly screen: boolean;
}

/** Найденное на карте: приложение или часть. */
export interface MapEntry {
  /** Ключ рисунка. */
  readonly key: string;
  readonly side: 'app' | 'back' | 'front';
  readonly label: string;
  /** Чья часть. */
  readonly owner?: string;
  readonly about: string;
}

/**
 * Части и приложения по ключу и по словам.
 * @see src/web/system-index.test.ts
 */
export class SystemIndex {
  private readonly parts = new Map<string, PlacedPart>();
  private readonly apps = new Map<string, MapApp>();
  readonly entries: readonly MapEntry[];

  constructor(readonly map: SystemMap) {
    for (const app of map.apps) {
      this.apps.set(app.key, app);
      for (const part of app.modules) {
        this.parts.set(part.key, { app, part, screen: false });
      }
      for (const part of app.screens) {
        this.parts.set(part.key, { app, part, screen: true });
      }
    }
    this.entries = [
      ...map.apps.map((app) => ({
        key: appKey(app.key),
        side: 'app' as const,
        label: app.label,
        about: app.about ?? '',
      })),
      ...[...this.parts.values()].map(({ app, part, screen }) => ({
        key: partKey(part.key),
        side: screen ? ('front' as const) : ('back' as const),
        label: part.label,
        owner: app.label,
        about: part.about,
      })),
    ];
  }

  part(key: string): PlacedPart | undefined {
    return this.parts.get(key);
  }

  app(key: string): MapApp | undefined {
    return this.apps.get(key);
  }

  /** Приложения и части по словам из названия и описания, лучшее — первым. */
  find(query: string): MapEntry[] {
    const byKey = new Map(this.entries.map((entry) => [entry.key, entry]));
    const nodes = this.entries.map(({ key, side, label, about }) => ({
      ...{ id: key, kind: side, label },
      description: about,
      props: {},
    }));
    const owner = ({ id }: { id: string }) => byKey.get(id)?.owner ?? '';
    return search(nodes, query, owner).flatMap(({ id }) => byKey.get(id) ?? []);
  }
}
