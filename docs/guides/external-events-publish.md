---
covers:
  - src/app/feed/feed-sender.ts
  - src/app/feed/outgoing-queue.ts
  - src/app/feed/stored-outbox.ts
  - src/app/feed/memory-feed.ts
  - src/app/feed/route.ts
  - src/app/feed/feed-routes.ts
  - src/app/feed/feed.types.ts
  - src/testing/example/feed/feed-example.assembly.ts
  - src/testing/example/feed/feed-example.service.ts
verified: e7a6820c
---

# Отдать своё событие другому приложению

**Назначение:** как сервис отдаёт своё событие соседям: договор, маршрут, где события ждут, отправитель, встроенный режим и застрявшее.

---

## 1. Когда и что нужно

- Сосед узнаёт о факте в твоём сервисе. Слушать чужое — [external-events.md](./external-events.md); не дошло — [external-events-stuck.md](./external-events-stuck.md).
- Путь: событие → база модуля или файл исходящих → `FeedSender` → шина ([event-bus.md](./event-bus.md)) → читатель. Нужен `dmg-core` от `0.34.0`, у пакета для подключающихся — `peerDependencies.dmg-core` от неё. **Шину поднимают раньше сервиса, сервис — раньше читателей.**
- Правила отправителя и провод — [transport-bus.md](../reference/transport-bus.md).

## 2. Договор и маршрут

Отдаваемому событию — `exposed: true`, его Def — в договоре пакета (модуль `external: true`, [external-service.md](./external-service.md) §3); пересобери `docs/state`. Маршрут — `route(событие, to)`: `to` — `'all'` или функция конверта, отдающая `{ app }`, `null` — никому. `to` — чистая функция: её зовут повторно. Сборка бросает: событие не из `modules` или не `exposed`, `exposed` из `modules` без маршрута, два маршрута, `F.secret` в полях. **В событие — id, а не слова людей:** поля лежат открыто 30 дней и дольше.

**Своё событие уже несёт слова** (основание, описание) — наружу его не открывай: отправитель относит конверт целиком, договор полей не срезает. Заведи рядом событие-весть с одними id: своя группа `EventDef.define('<модуль>.<агрегат>', …)` в отдельном файле (CODE-01), в Def агрегата — `events: { ...PolisEvents, ...PolisNoticeEvents }`, операция порождает оба и называет оба в `emits`. Ведёшь историю из `Outbox` — отсей весть там: запись о том же уже есть.

Пакет для подключающихся отдаёт договор, события-вести (на них пишут реакцию) и `Published` (§4).

## 3. Где события ждут отправки

Модуль с базой ([module-store.md](./module-store.md)) — объявление базе, записи и события пишутся одной фиксацией:

```ts
import { join } from 'node:path';
import { FeedSender, HttpFeed, type Published, route } from 'dmg-core/app';
import { SqliteStore } from 'dmg-core/app/sqlite';

const outgoing = {
  modules: [ExternalTodoModuleDef], // договор
  routes: [route(TaskEvents.assigned, 'all')],
};
const store = new SqliteStore({ path: join(dataDir, 'todo.db'), modules: [FeedTodoModuleDef], clock, outgoing });
const tasks = new TaskSqliteRepo(store); // его получает фабрика модуля в `ApiApp`
```

Адресату вместо `'all'`: `route(событие, ({ payload }) => ({ app: payload.app }))`.

Модуль на JSON-файлах не меняется: `StoredOutbox` над отдельным файлом исходящих вместо `outbox` приложения — сборка в [transport-bus.md](../reference/transport-bus.md), «Модуль на JSON-файлах», образец — [feed-example.service.ts](../../src/testing/example/feed/feed-example.service.ts). Что он теряет и чего требует:

- запись в JSON и событие не атомарны: что теряется и когда — «Что теряется» в [transport-bus.md](../reference/transport-bus.md);
- занятый файл исходящих держит операцию до 2 с и чужую за ней;
- копия `outgoing.db`, идущая дольше 2 с, может терять события; файл при живом процессе не стирать и не подменять;
- зависший `next` (история продукта, шина процесса) останавливает все `put`;
- в файл ложатся все события модуля, и внутренние, со всеми полями; отданное и внутреннее стирает первая запись после 30 дней, а слова, исправленные в продукте, здесь остаются прежними — назови файл в описании данных;
- `F.secret` в любом событии модуля файла — отказ сборки;
- события модуля и в базе, и в файле — маршрут нужен в обоих.

## 4. Отправитель и раннер

```ts
const sender = new FeedSender({
  app: 'example-tasks', // имя приложения — одна константа на команды, шину и читателя
  feed: new HttpFeed({ url }), // адрес шины
  stores: [store], // все базы и файлы исходящих
  api, logger, clock,
});
export const tasksEvents: Published = { name: 'example-tasks', modules: [ExternalTodoModuleDef] };
```

`Published` — то, что отдаёт пакет сервиса подключающимся; `name` равно `app` отправителя, адрес шины приложение называет само. Раннер (образец — [feed-example.process.test-kit.ts](../../src/testing/example/feed/feed-example.process.test-kit.ts)):

```ts
const off = service.start(); // реакции сервиса на свои события
const server = Bun.serve({ hostname: '127.0.0.1', port, fetch: handle });
sender.start(); // сервис уже слушает: читатель, получив весть, сразу спрашивает издателя
for (const signal of ['SIGTERM', 'SIGINT'] as const) { // pm2 шлёт SIGINT
  process.on(signal, () => {
    // входы (и читатель шины, если есть), реакции, отправитель последним
    void server
      .stop()
      .then(off)
      .then(() => sender.stop())
      .then(() => process.exit(0));
  });
}
```

- `stop()` прощается с шиной и длится до 6 с: `kill_timeout` — эти 6 с и сверх них то, за сколько сервис дожимает свои запросы и начатые реакции ([event-reaction.md](./event-reaction.md#9-повторы-и-порядок)). Обычно событие уходит за секунду-две. Очередь `stop()` не досылает: записанное перед самой остановкой уйдёт после запуска.
- **Адреса шины нет** (она у сервиса не обязательна) — база исходящих остаётся в сборке, а `FeedSender` не строят: события ждут в `new` без срока, и **с появлением адреса уйдут все**, хоть годовой давности: читатель с закладкой получит «исключён» о том, кого давно приняли обратно.
  - Шину не планируешь — пустое объявление с первого дня: `outgoing: { modules: [], routes: [] }`. Уже накопленного оно не убирает.
  - Накопленное не нужно — до включения адреса, при остановленном сервисе, удали `outgoing.db`; у базы модуля первый запуск отправителя — с маршрутом `() => null`, пока `state().new` не станет 0.
- `flush()` вне сервиса — только для тестов: новый экземпляр становится текущим издателем, прощания сервиса шина не услышит. Событие, записанное другим процессом того же сервиса (CLI), отправитель сервиса подберёт сам — если у того процесса та же сборка с базой исходящих.
- `FeedSender` сверяет все свои (не `external`) модули `api`: у каждого `exposed`-события должна быть база или файл исходящих в `stores` с `outgoing` и маршрутом, иначе сборка бросает. Если издатель и слушатель в одном процессе и часть своих событий не отдаётся, выход — база такого модуля с маршрутом `() => null` (`route(событие, () => null)`) или `api` без него: `api: { defs: api.defs.filter((m) => m.name !== 'users') }`.

## 5. Встроенный издатель

Сервис, который пакет поднимает внутри приложения, отдаёт события в шину в памяти, а шина процесса у него **своя** — на шине приложения реакция исполнится дважды.

```ts
import { MemoryFeed } from 'dmg-core/app';

const embedded = new MemoryFeed({ clock, logger });
const service = new UsersServiceApp({ mode, dataDir, users, feed: embedded }, { logger }); // сборка из пакета сервиса
embedded.attach('users', service.sender); // `start()` отправителя не зовут
const unsubscribe = service.start(); // реакции сервиса — на его шине процесса; при остановке — await unsubscribe()
const publisher = { ...usersEvents, feed: embedded, progress, resync }; // в `publishers` читателя
```

Негде держать файл — `path: ':memory:'` у исходящих. Пакет даёт не сервис, а модуль в памяти ([external-service.md](./external-service.md) §5) — ничего этого не нужно: модуль стоит в `ApiApp` приложения, и его события идут прямо по шине процесса; издателя в `publishers` не называй: читать у него нечего.

Чтение само дожидается отправителя. Журнал в памяти: после перезапуска место читателя потеряно (`warn`), недошедшее поднимает сверка.

## 6. Застряло

Застрявшее держит база исходящих; выведи своей командой продукта:

```ts
const { new: waiting, refused, oldest } = await store.state();
const returned = await store.resend(eventId); // без id — все отказанные
```

`refused` — отдать нельзя (причина в строке и в `error`), `new` — ждёт шину или `start()`, `own` — наружу не идёт: у внутреннего события модуля это норма. Дальше — [external-events-stuck.md](./external-events-stuck.md).

## 7. Бэкап

Что копировать и как — [module-store.md](./module-store.md) §6. В описании данных сервиса назови базу модуля, `outgoing.db` и `feed.db` шины: поля событий лежат во всех трёх.
