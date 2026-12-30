# Фаза 5. Наименьший клиент и граница «взятое — своё»

**Назначение:** решение и бриф исполнителю. Рамка — [бриф 5](./5-sample.md) (Р3а, Р5а), [5d](./5d-guide-from-zero.md), правки после ревью — [5e](./5e-after-review.md).

**Репозиторий** — dmg-ui, ветка `web-app`, **после слияния С9**. Проба — клон `/tmp/claude-1000/s/915341053273/scratchpad/design5f/repo`, ветка `probe`, коммит `8dd798a9` на базе `a6e76508` (без С9). Это образец разреза, не сдача: патчем не накладывать, С9 правит те же файлы. Проект читателя на взятых папках — `design5f/library`. Номеров решений не брать; `docs/decisions.md`, `CHANGELOG.md`, `docs/roadmap/` пишет координатор.

**Решено координатором (2026-12-30):** К1 — в, К2 — г, К3 — в; ошибка кита с `row.forms` и `row.opens` входит в сдачу Б. База — `f8a9f38c`, С9 в ней уже есть. Договор пакета не меняется, поэтому согласовывать с `dmg` до этапа 3 нечего.

## Цель

Продукт берёт из примера папки целиком и **не правит их**; правит только свои короткие файлы. Новая версия пакета — `cp` и `diff`, а не сверка руками. Учебное приложение стоит на тех же папках: второго клиента, который разойдётся, нет.

## Развилки

| | Варианты | Цена | Выбор |
|---|---|---|---|
| **К1. Наименьший клиент** | а) отдельный файл рядом с учебным; б) кусок пакета; в) папка `page-kit`, на которой стоят и учебный, и наименьший | а) два запуска и два каркаса, расходятся молча; б) нужны DOM, `svelte` и разметка — её D-UI-251 из пакета отверг; `startPage`, `openPage`, `PageFrame`, слова — договор навсегда; в) перенос файлов и пять сторожей | **в** |
| **К2. `web-app-kit`** | а) копия, как сейчас; б) весь в пакет; в) в пакет один `ScreenSession`; г) копия, которую не правят, без лишнего для Svelte | ниже, числами | **г** |
| **К3. Выход** | а) оставить в `client/`; б) в пакет; в) папка `page-leave` | а) у продукта не собирается; б) адреса и вход — политика продукта (D-UI-257); в) одна развязка — адреса | **в**, отдельной работой |

### К2. Что в ките

| Файлы | Строк | Природа |
|---|---|---|
| `screen-session.ts` | 155 | правило без DOM — единственный кандидат в пакет |
| `screen-model.ts`, `.types.ts`, `screen-acts.ts` | 729 | правила вперемешку с `data-*`, классами и порядком строк |
| `screen-views.ts`, восемь `.svelte` | 545 | вид |
| `screen-texts.const.ts` | 27 | слова; половина — учебных модулей |
| `plain-draw.ts`, `plain-module.ts` | 567 | только «без фреймворка» |
| `react-module.ts` | 50 | только React |

Продукту на Svelte нужны 14 файлов, 1456 строк; читатель взял 2023.

### К2. Что делает продукт при следующем исправлении

| Где исправление | Копия, которую правили (сейчас) | Копия, которую не правят | Пакет |
|---|---|---|---|
| `ScreenSession` | найти свои отличия в 2023 строках, слить | `cp`, `diff`, `check` | поднять версию; сменился договор — ещё и правка |
| модель, вид, действия | то же | та же команда | то же; каждая смена разметки — ломающая |
| каркас, запуск (`page-kit`) | слить с 352 своими строками клиента | та же команда | то же |
| стили раскладки | слить 604 строки | та же команда | то же, что `parts.css` |

- `ScreenSession` в пакете — ещё 9–10 публичных членов. Из восьми его коммитов пять исправлений шли вместе с моделью и видом: копию пришлось бы обновлять всё равно.
- **Объём взятого не падает:** кит 1456, `page-kit` 724, `page.css` 552, сервер 306 — около 3040 строк. Падает то, что пишут и сверяют руками: клиент — 352 → 134 строки.
- Слабое место: забытое обновление молчит. Смену договора поймает `tsc`, смену поведения — нет. Лечится строкой `diff` в гайде; механики в пакете не заводим.
- Пересмотреть `ScreenSession` — на втором продукте или при первом его исправлении после того, как школа взяла копию. Перенос дешёв: удалить файл, заменить импорт, остальное покажет `tsc`.

## Сдача А. `page-kit` и наименьший клиент

Всё — в `packages/example/src/runners/web-app/`. Папки лежат на одной глубине, поэтому пути импортов после `cp` верны.

| Папка, файл | Что | У продукта |
|---|---|---|
| `page-kit/page-start.ts` | `startPage`, `openPage` | не правят |
| `page-kit/module-entries.ts` | `moduleEntries` | не правят |
| `page-kit/PageFrame.svelte` | полосы, области, `leftActs`, слова места, «Закрыть» | не правят |
| `page-kit/page-words.types.ts` | `PageWords` — 17 слов | не правят |
| `page-kit/{press-guard,theme-source,shell-focus,web-app-start}.ts` | переезд из `client/` с тестами | не правят |
| `page-kit/page.css` | раскладка `.app-*` и классы кита | не правят |
| `smallest/{main,start-client,web-app-modules,shell-texts.const}.ts`, `Shell.svelte` | окно и `/_socket`; приложение; таблица модулей; слова; знак и меню | копируют в `client/`, правят |
| `client/app.css` | шрифты, `--dmg-font`, тон и цвета, `.app-faults` | свой лист с темой |

```ts
// page-start.ts
export type PageEnv = {
  readonly browser: Window; readonly root: HTMLElement; readonly origin: string;
  connect(): WebSocket; reload(): void; log(text: string): void;
};
export type PageStartSpec = {
  load(): Promise<AppCodeLoaders>;
  ready(end: ClientEnd, codes: AppCodeLoaders, reconnector: PageReconnector): Promise<void>;
  admit?(): Promise<void>;   // вход: до первого соединения
  lost?(): void;             // попытка соединиться не удалась
  readonly words: { readonly unavailable: string; readonly later: string; readonly retry: string };
};
export const startPage: (env: PageEnv, spec: PageStartSpec) => Promise<void>;

export type PageOpenSpec =
  Pick<PageClientSpec, 'app' | 'end' | 'codes' | 'stepPlace' | 'reviveSubject'> &
  Required<Pick<PageClientSpec, 'placements'>> & {
    readonly routes: readonly PageRouteDef[];   // не PageRoute[]: так требует ModulePassports.of
    readonly history: PageHistoryPort;
    entries(client: PageClient, passports: readonly ModulePassport[],
      fault: (module: string) => void): readonly ModuleEntry<HTMLElement>[];
  };
export type OpenPage = {
  readonly client: PageClient; readonly shell: ModuleShell<HTMLElement>;
  readonly passports: readonly ModulePassport[];
  boot(): Promise<void>;     // ссылки и первый экран; после mount
};
export const openPage: (env: PageEnv, spec: PageOpenSpec) => OpenPage;

// module-entries.ts
export type ModuleSource = readonly [AnyUiModuleDef,
  (pages: ModulePages, client: PageClient) => Promise<ModuleCode<HTMLElement>>];
```

`PageFrame` — пропсы `shell`, `passports`, `drafts`, `words: PageWords`, `update()`; сниппеты `top(current, notice)`, `enter?()` — кнопка в полосе «Вход закончился», `signIn?(notice)` — как войти на месте области, `after?()`.

**Порядок в `ready`:** `drafts` → `openPage` → `reconnector.follow` → очистить `root` → `mount` → `boot()`.

**Учебный клиент** — `startPage` и `openPage` плюс вход сверху: `admit`, `lost`, `TabHistory`, `stepPlace`, `reviveSubject`, владелец черновиков, `TabPerson`, обёртка `tellUnloaded`. Его `Shell.svelte` — `PageFrame` со своими сниппетами: шапка, вход, права, «Выйти» и «Выходим…» из С9, учебные сбои. Таблица модулей у обоих одна — `smallest/web-app-modules.ts`. Всё, что С9 изменила в выходе, остаётся в `client/`. В `page-kit` нет ни имён примера, ни входа.

**Поправить за переносом:** корневой `tsconfig.json` (`exclude`) и `runners/web-app/tsconfig.json` (`include`); `checks/tsconfig.test.ts`; `checks/browser-globals.ts` (`BROWSER_ALLOWED`); `checks/parts-css.test.ts` → `page.css`; `checks/parts-contrast.test.ts` — тема в `app.css`, фон в `page.css`, читать оба; `server/web-app-product.ts` (`SHEETS`) и `server/page-server.test.ts` — два листа, сначала `page.css`; ссылки в `web-modules-page.md`, `web-channel-client.md`, `web-channel-parts.md` (DOC-04 назовёт). `client/fonts` не переносить: на путь смотрят `files` пакета и `checks/package-files.test.ts`.

### Тесты сдачи А

Сначала красное.

- **Взятое не знает примера** (`checks/`): нетестовые файлы `page-kit` импортируют только соседей, `dmg-ui*`, `svelte` и `web-app-kit/screen-model`; `web-app-kit` — только соседей, `dmg-ui*`, `svelte`. Без этого `cp` однажды перестанет собираться.
- **Наименьший клиент:** `pageAssets` собирает `smallest/main.ts`, каждый модуль — своим куском, `/_me` в сборке нет.
- **Браузерный, один файл:** `servePage` со `smallest/main.ts` — первый экран, переход по меню, действие с ответом, соседняя область открыта и закрыта, обрыв связи — полоса и возврат.
- **Без связи кнопки входа на месте области недоступны.** В пробе сниппет получал не тот довод, кнопки не гасли, а все 188 тестов были зелёными.
- `openPage` и `startPage`: `admit` раньше соединения; отказ загрузки кода — слова и «Повторить»; `lost` на неудачную попытку.
- Существующие тесты учебного клиента не переписывать, менять только пути.

## Сдача Б. Кит и гайд

### Кит

1. `plain-draw`, `plain-module` с тестами → `web-app-kit/plain/`; `react-module` → `web-app-kit/react/`. Поправить импорты, `checks/dom-sink-scanner.ts` и его тест (путь `plain-draw.ts`).
2. `screen-texts.const.ts`: остаются `yes, no, check, update, sending, late, choose, marked, pick`; остальное — к модулям, которые это говорят (`users`, `todo`, `profile`, `missing`, `announcements`).
3. **`ScreenView.svelte` не рисует `row.forms` и `row.opens`:** модель убирает названное действие из общего списка, и оно пропадает с экрана. Рисует их только `plain-draw`. Дорисовать по его образцу; тесты — в `svelte-build.screen-view.test.ts`: форма у строки, кнопка открытия, в общем списке их нет.

### Гайд

Лист — не длиннее 150 строк; каждый кусок кода — из проекта, который прошёл `check`.

| Где | Что |
|---|---|
| §1, §4 | поставщик — сразу после набора, целым объектом: `export default { def, providers: [new UiGraphProvider({ set, apps: [], channels: [{ name: 'web-app' }] })] } satisfies GraphApp`. Без поставщиков `arch:check` красный (13 нарушений `ARC-13` и `ARC-08`), без `apps` — бросок. В §10 дополнить: `apps` и `PageGraphProvider` |
| §4 | `ui-app` и `routes` на два раздела целиком; `placements: []`, пока соседних областей нет |
| §4 или `web-modules-page.md` §5 | как действие попадает в строку: `row: { list, key, label }`, `list` совпадает с `items.list`; `label` — поле элемента списка. Равен названию строки — кнопкой становится название, иначе кнопка рядом |
| там же | действие строки со своим полем (`UI-38`): строка открывает карточку рядом, поле — в её форме, ключ берёт код экрана из `params`. Образец — `taskCard.assign`. Не список выбора |
| §5 | кит без `plain/` и `react/` |
| §6 | переписать: команды ниже; что править в пяти файлах `client/`; `client/main.ts` — вход сборки, `/_socket` — адрес из `page-server.ts`. Разметка каркаса, таблица помощников и порядок запуска больше не нужны |
| §6 | `leave-mark.ts` и `tab-leave.ts` убрать; одна фраза: выход берут вместе со входом |
| §8 | `sheets` — `page.css`, затем `app.css` |
| §9 | `refresh: [{ event, any: true }]` — пример |
| там, где `docs gen` | «нет `*.view.ts` … `web-app`» — ожидаемо, когда экран рисует `web-app-kit`; на код выхода не влияет |
| конец | обновление взятого: `cp`, `rm` тестов, `diff -r -x '*.test.ts'`; своё в этих папках не держать |

```sh
FROM=node_modules/dmg-ui/packages/example/src
cp -r $FROM/runners/web-app/page-kit src/runners/web-app/
cp -r $FROM/runners/web-app/smallest src/runners/web-app/client
cp -r $FROM/frontend/web-app-kit src/frontend/
rm -r src/frontend/web-app-kit/{plain,react}
rm src/runners/web-app/page-kit/*.test.ts src/frontend/web-app-kit/*.test.ts
```

Команда для `smallest` верна только в первый раз: при обновлении `client/` не трогать. Написать это рядом с ней.

## Отдельной работой: выход

До шага «вход» у школы, не в фазе. `who-am-i`, `tab-person`, `tab-history`, `leave-mark`, `tab-leave` с тестами — в `runners/web-app/page-leave/`. Наружу их держит одно: `WEB_PATHS` из `runners/web/common`. Свой `page-leave/leave-paths.const.ts` — три адреса и приставка ключа вместо `example-web-app:left:`; равенство адресов серверу примера держит тест. Продукт правит только этот файл. Нужен `valibot`. Лист гайда — «Вход и выход»: что отвечает `/_me`, что стирает `/_leave`, куда это встаёт (`admit`, `lost`, `history`, `stepPlace`, `reviveSubject`, сниппеты `enter` и `signIn`).

## Порядок

| Сдача | Когда |
|---|---|
| А — `page-kit`, `smallest`, стили | фаза 5, после С9 |
| Б — кит и гайд | фаза 5, после А |
| Третий читатель с пустого каталога | закрывает фазу |
| Выход и его лист | до шага «вход» у школы |
| Предупреждение `docs gen` о `*.view.ts` | отдельно: у школы это 61 строка на прогон, за ними не видно настоящих. Канал должен уметь сказать «вид рисует набор» — договор пакета |
| `ScreenSession` в пакет | второй продукт или первое исправление |

## Приёмка

- `bun run check` — код 0, ни один сторож не ослаблен; новые папки добавлены в списки поимённо.
- Браузерные: новый файл наименьшего клиента и все `example-web-app*`, `example-web-focus` — код 0. Вид учебного приложения не изменился: снимки до и после совпадают.
- Экспорт пакетов не изменился.
- Проект с пустого каталога: команды из §6, `check` — 0, `diff` взятых папок с образцом пуст, сервер отдаёт страницу.
- Для каждого нового теста названо, без чего он краснеет.

## Не делаем

- Новых экспортов пакета и настроек «чей вид».
- Проверку свежести копии в `dmg-ui` или `dmg-core`.
- Перевод учебного сервера на `page-server.ts`.
- Слежение за выпуском в `smallest`: полоса «Обновить» есть в `PageFrame`, политика — у продукта.
