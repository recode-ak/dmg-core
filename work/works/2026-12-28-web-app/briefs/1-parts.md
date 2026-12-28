# Фаза 1. Страница из частей

**Назначение:** бриф исполнителю. Рамка — [план](../plan.md), договор модуля — [Т1, § 3](../storms/t1-modules.md#3-договор).

**Репозиторий** — dmg-ui, ветка `web-app`, копия `/home/nur/dev/worktrees/dmg-ui/web-app`. Все пути ниже — от неё. Правила — её `AGENTS.md`.

## Цель

`bun run example:web-app` открывает страницу, где разделы одного приложения написаны на Svelte, на React и без фреймворка, работают через настоящий `PageClient`, а сломанный раздел не трогает остальные. Вида нет: голая разметка.

Не входит: сохранение набранного, гость, смена прав, стили, слова состояний, гайды.

## Что уже есть

| Что | Где |
|---|---|
| Старый раннер, образец сборки страницы | `packages/example/src/runners/web`: порядок запуска клиента — `client/runner-client.ts`, жесты — `view/gestures.ts` |
| Экраны, их код, люди, маршруты | `platform/ui`, `runners/example-codes.ts`, `runners/web/common`, `example-pages.*` |
| Состояние области | `client.source(region)`: `ViewSource<PageViewState>`; новый объект — только на новое событие |
| Формы области | `PageFormModel.of(state)`, `settle(page, outcome)` в `packages/web-ui/src/view` |
| Проверенная проба места и адаптеров | `/tmp/claude-1000/s/073733210064/scratchpad/t1/shell`: `module-slot.ts`, `svelte-module.ts`, `Frame.svelte`, `react-module.tsx`, `Slot.svelte` |
| Проверенная сборка | `/tmp/claude-1000/s/073733210064/scratchpad/design/build/build.ts` |

Пробы — образец поведения, а не код для копирования. Каталога в `/tmp` нет — хватит этого листа и Т1.

## Шаги, каждый — свой коммит

**1. Зависимости и типы.** `devDependencies`: `svelte`, `react`, `react-dom`, `@types/react`, `@types/react-dom`, `@sveltejs/ts-content-mapper`, `typescript` `^7.1.2`. `svelte` — ещё в `peerDependencies` с `optional` в `peerDependenciesMeta`. В `dependencies` — ничего. До и после — `df -h /home`. TypeScript 7.1 даёт одну ошибку: `packages/example/src/frontend/todo/logic/shared/tasks-section.pcode.test.ts:50` — поправить тип в тесте. Нижняя граница поднимается и в `package.json`, и в `bun.lock`.

Новая программа `packages/example/src/runners/web-app/tsconfig.json`: `lib` с `DOM` и `DOM.Iterable`, `jsx: react-jsx`, `types: ["bun","node","svelte"]`, `"contentMappers":[{"package":"@sveltejs/ts-content-mapper","include":["./**/*"]}]`. В неё входят клиент раннера, `packages/web-svelte/src`, `frontend/*/web-app`, `frontend/web-app-kit`; из корневой программы их исключить. В `tslint` добавить `tsc --noEmit --runExternalCode -p …`: без флага — ошибка TS18068.

**2. `packages/web-ui/src/module/`.** Без DOM, без `setTimeout`, без слов svelte и react: их ловят проверки, даже в комментариях.

```ts
type ModuleCode<Target> = { contract: number; show(target: Target, given: ModuleGiven, host: ModuleHost): Shown };
type Shown = { update(given: ModuleGiven): void; remove(): void | Promise<void>; ready?: Promise<void> };
type ModuleEntry<Target> = { passport: ModulePassport; load(attempt: number): Promise<ModuleCode<Target>> };
type ModuleHolder<Target> = { open(): Target; close(target: Target): void };   // создать и снять узел
type SlotState = { status: 'empty' } | { status: 'loading' | 'shown'; module: string }
  | { status: 'failed'; module: string; reason: 'unavailable' | 'outdated' | 'crashed' };
class ModuleSlot<Target> implements ViewSource<SlotState> {
  constructor(holder: ModuleHolder<Target>, spec: { clock: PageClock; limitMs: number; go(href: string): void; faults(module: string, error: unknown): void });
  put(entry: ModuleEntry<Target>, given: ModuleGiven): void; retry(): void; clear(): void;
}
class ModulePages { constructor(client: PageClient, module: AnyUiModuleDef); at(region: PageRegionName): ModulePage }
type ModulePage = {
  source: ViewSource<{ state: PageViewState; forms: PageFormSet }>;
  send(form: PageForm): Promise<ActionOutcome | LocalOutcome | undefined>;   // undefined — форма не готова
  press(button: PageRowButton): Promise<ActionOutcome | undefined>;
  confirm(): Promise<ActionOutcome | undefined>; open(address: AddressJson): Promise<void>; close(): void;
};
class RegionModules<Target> { constructor(spec: { client; region; slot; entries; given }); start(): () => void }
```

`ModuleGiven`, `ModulePassport`, `ModuleHost` — по Т1, но `go(href)` без второго аргумента: шаг или замену решает `stepPlace` истории. `call`, `keep`, `kept` пока не делать. `send` у `kind: 'local'` зовёт `client.local`, у действия без полей — `submit` с пустым входом. `ModulePassports.of(app, routes)` собирает паспорта из описания: меню — маршруты с `visible: true`, одинаковый адрес у двух модулей — бросок. `ModuleViews.of(module, [ModuleView.for(ScreenDef, view)])` — реестр «экран → вид» с полнотой UI-06 через `UiCompleteness`, как `PageViews`.

**3. `packages/web-svelte`, вход `dmg-ui/web-svelte`.** `svelteModule(View, props?)`, `Frame.svelte` с `<svelte:boundary onerror>`, `ModulePlace.svelte` — место в разметке каркаса. Правила держать в `.ts`: сканеры `.svelte` не читают.

**4. Раннер, набор, виды.** `platform/ui/example-web-app-ui.set.ts` — набор из `todo`, `users`, `profile` и двух учебных модулей без домена (`reads: []`): `faulty` (параметр `when: 'show' | 'later'`) и `missing`. Виды: `todo` — Svelte, `users` — React, `profile` — без фреймворка, все в `frontend/<модуль>/web-app/index.ts`; адаптер React — в `frontend/web-app-kit`. Каркас страницы — на Svelte. Серверные классы старого раннера получают приложение, набор, коды и вход клиента параметром; прежние значения — по умолчанию.

Сборка: `ClientBundle` с `splitting`, `naming: { entry: '_app.js', chunk: '_c-[hash].js' }`, `conditions: ['browser']`, `define` для `process.env.NODE_ENV` = `"production"` и плагином, который зовёт `compile` из `svelte/compiler` (`css: 'external'`, `runes: true`). CSS из `compile` складывается в `/_app.css`. Какой кусок чей — `metafile.outputs[*].entryPoint`. Старый раннер собирается одним файлом, как раньше.

Кусок `missing` сервер отдаёт через раз: первый запрос — 503, следующий — код. Счётчик — на пропуск человека.

**5. Браузерные тесты** — `browser/example-web-app*.browser.test.ts`, фикстура по образцу `example-web.fixture.ts`.

## Тесты до кода

Юнит, `ModuleSlot` (`ManualPageClock`, узел — простой объект):

1. `put` грузит и показывает; второй `put` того же модуля — `update`, узел тот же.
2. Другой модуль: прежний узел снят до загрузки нового; `remove` позван один раз.
3. Опоздавшая загрузка прежнего модуля не показывается.
4. Прошло 10 с — `failed/unavailable`; код пришёл позже — показан.
5. `load` отклонён — `unavailable`; незнакомый `contract` — `outdated`.
6. Бросок в `show`, в `update`, вызов `host.failed` — `crashed`, узел снят, ошибка в `faults`.
7. `retry` после `crashed` зовёт `load(1)`; `host.failed` от снятого показа не действует.
8. Бросок или отказ `remove` — в `faults`, новый модуль показан.

Юнит, остальное:

9. Паспорта: меню из маршрутов, пересечение адресов — бросок.
10. `RegionModules`: адрес чужого модуля — смена; области `main` и `side` держат разные модули; `refused` и пустая область — `clear`.
11. `ModulePage`: экран другого модуля в источник не попадает; один объект состояния — один набор форм; после отправки форма чистая.
12. `ClientBundle`: кусков несколько; `node:` в ленивом куске найден.

Браузер:

13. Список задач и карточка человека рядом; в сети кусок `users` появился только после её открытия.
14. Создать задачу формой; ввод во время обновления данных не потерял текст и фокус.
15. `faulty` при показе и после показа: меню и соседняя область работают, «Повторить» показывает раздел.
16. `missing`: отказ, «Повторить» перезагружает страницу, раздел открылся.
17. «Назад» и «Вперёд» между разделами на трёх технологиях; прямая ссылка на каждый.

## Ловушки

- **Chrome помнит неудачный `import()`** до перезагрузки страницы. «Повторить» у `unavailable` — `location.reload()`, у `crashed` — `slot.retry()`.
- **Ошибку в обработчике нажатия** не ловят ни `svelte:boundary`, ни React. `faulty` `later` меняет состояние, а падает отрисовка.
- **Форма после `settle`** забыта, а события от клиента нет: `ModulePage` сам пересчитывает формы и оповещает.
- **`$effect` вокруг `slot.put`** — через `untrack`, иначе место подпишется на своё же состояние.
- **Код экранов (`scode`) — во входном куске.** Если он не приедет, область останется пустой, а `retry()` промолчит.
- **`process.` в сборке.** В `react-dom` остаётся `process.emit`. Проверку слов снять только с куска, где есть вход `react-dom`; тест — что в других кусках она работает.
- **Проверки репозитория** потребуют записи о новых местах: `checks/package-directions.ts`, `core-import-scanner.ts`, `browser-globals.ts`, `package-manifest*.test.ts`, `tsconfig.test.ts`, `repo-file-names.test.ts`, `biome.json` (новый `server/main.ts`; для `*.svelte` выключить `noUnusedVariables` и `noUnusedImports` — ложные срабатывания). Место добавить, правило не ослаблять.
- **Поставка.** Новое (`packages/web-svelte`, файлы `.svelte`) должно попадать в `files` манифеста. В поставляемых листах путь к файлу вне `files` — кодом, а не ссылкой: со следующего ядра такая ссылка — красный гейт.
- **`scripts/consumer-smoke.sh`** не умеет `.svelte`. В тесте манифеста — явное исключение для `./web-svelte` с причиной; установку проверит фаза 5.

## Не трогать

Поведение и тесты старого раннера, снимки `ExampleUiSetDef`, публичные методы `PageClient` и `PageFormModel`, ядро `packages/core`, dmg-core.

## Приёмка

| Команда | Итог |
|---|---|
| `flock "$HEAVY_RUN_LOCK" bun run check < /dev/null` | код 0; опечатка в `.svelte` даёт ошибку `tslint` (проверить и вернуть) |
| `flock "$HEAVY_RUN_LOCK" bun run browser < /dev/null` | код 0, прежние тесты без правок |
| `bun run example:web-app` | открываются все пять разделов, пути из тестов 13–17 проходят руками |

В сдаче: номера коммитов, итоги команд, размеры кусков (gzip), что отложено. Не хватает договора — спросить координатора, не додумывать.
