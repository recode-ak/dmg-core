---
covers:
  - src/cli/feed-command.ts
  - src/cli/feed/app-list.ts
  - src/app/remote/feed-endpoint.ts
  - src/app/sqlite/sqlite-feed.ts
---

# Поднять шину

**Назначение:** где и как запустить шину событий между приложениями: процесс командой пакета или внутри сервиса, свой каталог, порядок подъёма, потери.

---

## 1. Процесс или внутри сервиса

| Случай | Что брать |
|---|---|
| приложений несколько, своя проверка имени не нужна | своя шина: `dmg-core feed` |
| приложений всего два или нужна своя проверка имени | `FeedEndpoint` в раннере сервиса-издателя |

Вынести потом — сменить адрес у приложений. Провод, отказы запуска и `--apps` — [transport-bus.md](../reference/transport-bus.md).

## 2. Своя шина на сервере

**Свой каталог**, а не строка в конфиге соседа: его выкатка перезапускала бы шину, а откат вернул бы версию без команды. В каталоге — `package.json` с закреплённой версией `dmg-core`, пустой `data/` (сам не создаётся) и конфиг процесса. Запуск: `bun node_modules/dmg-core/src/cli/main.ts feed --data data --port <порт>`; приложения ходят на `http://127.0.0.1:<порт>`.

Процессу нужно: запуск самим `bun` с аргументами, остановка `SIGTERM` или `SIGINT` (его шлёт pm2), срок на неё больше 3 с. Пример для pm2 (файл — `*.config.cjs`; `interpreter: 'bun'` падает на `require()` файла `main.ts`):

```js
module.exports = {
  apps: [
    {
      name: 'dmg-feed',
      cwd: __dirname, // каталог шины: из него берутся `data` и `node_modules`
      script: 'bun',
      args: 'node_modules/dmg-core/src/cli/main.ts feed --data data --port 47651', // порт — свой свободный
      interpreter: 'none',
      kill_timeout: 5000,
    },
  ],
};
```

- **`/health`** (`GET`, без имени приложения) спрашивай раз в несколько секунд, со сроком больше 2 с: 200 — журнал читается и пишется, `publishers` с полем `absent` — издатель молчит или остановлен.
- **`--apps <адрес>`** — откуда шина узнаёт приложения (операция `listApps` модуля `apps`); необязателен и только убирает лишнее предупреждение.
- Одна шина на каталог. `127.0.0.1` и имя в `dmg-app` — адрес, а не замок: не открывай порт наружу.

## 3. Внутри сервиса

```ts
import { join } from 'node:path';
import { FeedEndpoint } from 'dmg-core/app';
import { SqliteFeed } from 'dmg-core/app/sqlite';

const bus = new SqliteFeed({ path: join(dataDir, 'feed.db'), clock, logger });
const endpoint = new FeedEndpoint({ feed: bus, logger }); // identify — своя проверка имени
const fetch = (request: Request) =>
  new URL(request.url).pathname === '/events' ? endpoint.handle(request) : handle(request);
```

Сервер — `hostname: '127.0.0.1'`; отправителю этого сервиса дают `feed: bus` без HTTP. `/health` здесь свой.

## 4. Порядок и обновления

**Шина → издатели → читатели**, обновляются в том же порядке: старая шина откажет в незнакомом ей виде адресата. Лежит шина — события ждут у издателей и потом доходят по порядку, и устаревшие напоминания тоже.

## 5. Потери и копия

- Журнал потерян — читатели получат `lost` и сверятся, поэтому в бэкап `feed.db` не берут.
- Если всё же копируешь (`VACUUM INTO`): пока идёт копия, шина не принимает партий, дольше 30 с — издатели замолчат для всех (500 МиБ — 20 с на машине разработки). Копируй в тихий час и не запускай шину, пока копия идёт.
- Записи об издателях и читателях — в `/health`; кто что получил — [external-events-stuck.md](./external-events-stuck.md).
