// dmg-core/app/sqlite — лента событий и база модуля в файле SQLite. Отдельный
// вход: `bun:sqlite` в `dmg-core/app` ломает сборку для браузера.

export { SqliteEventFeed } from './sqlite-event-feed';
export { SqliteStore, type SqliteWrite } from './sqlite-store';
