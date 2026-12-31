import type {
  MapApp,
  MapPart,
  SystemMap,
} from '../../../system/system-map.types';

/** Часть и приложение по ключу: то, что ищут и рисунок, и панель. */
export class Index {
  private readonly parts = new Map<
    string,
    { readonly app: MapApp; readonly part: MapPart; readonly screen: boolean }
  >();
  private readonly apps = new Map<string, MapApp>();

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
  }

  part(key: string) {
    return this.parts.get(key);
  }

  app(key: string): MapApp | undefined {
    return this.apps.get(key);
  }
}
