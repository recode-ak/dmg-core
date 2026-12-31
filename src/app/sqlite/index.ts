// dmg-core/app/sqlite — шина событий и база модуля в файле SQLite. Отдельный
// вход: `bun:sqlite` в `dmg-core/app` ломает сборку для браузера.

export { SqliteFeed } from './sqlite-feed';
export {
  type BrokenRecord,
  type SqliteColumns,
  SqliteRepository,
} from './sqlite-repository';
export { SqliteStore, type SqliteWrite } from './sqlite-store';
