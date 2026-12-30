# Ф2. Приложение ставится на телефон и открывается без сети

Код — ветка `web-app` dmg-ui; корень путей ниже — `packages/example/src/runners/`. Пакеты `packages/core`, `packages/web-ui` и ядро не меняются. Почему так — [разбор](../pwa.md). Два хода, каждый — своя сдача.

## Цель

Человек поставил приложение на главный экран — из меню, само оно не просится. Открывает со значка: файлы второй раз не качаются. Сети нет или сервер молчит 3 с — «Нет связи» нашими словами, и страница откроется сама. Вышел новый выпуск — «Вышло обновление» и у страницы без входа, набранное цело. Сломанный worker снимается одной настройкой. Пришёл по ссылке из чата — остался тем же человеком.

Форма написана и прогнана в Chrome на `page-server.ts`: [`probes/p7-form.patch`](../probes/p7-form.patch), ложится на `6bde62ae` (Ф1). Это образец, а не сдача: тестов в ней нет, учебный сервер не тронут, кроме срока cookie. Расходится с листом — верен лист.

## Ход 1. Файлы по хешу, пропуск, срок входа и новый выпуск

1. **`web-app/server/page-files.ts`** — новый, берётся в проект вместе с сервером:
   ```ts
   export type PageFile = {
     readonly body: string | Uint8Array<ArrayBuffer>;
     readonly headers: Readonly<Record<string, string>>;
   };
   export const lastingFile: (body: PageFile['body'], type: string) => PageFile;
   export const freshFile: (body: PageFile['body'], type: string) => PageFile;
   export const contentHash: (body: PageFile['body']) => string; // sha256, 8 знаков
   ```
   Оба ставят `Content-Type` и `X-Content-Type-Options: nosniff`; `Cache-Control` — `public, max-age=31536000, immutable` у первого, `no-store` у второго.
2. **`web-app/server/page-assets.ts`.** `PageAssets` → `{ entry, sheet, styles, files }`: пути `/_app-<хеш>.js` и `/_app-<хеш>.css`, текст стилей, `files: ReadonlyMap<string, PageFile>` со входом, кусками, стилями и шрифтами.
   - Имя входа даёт `naming: { entry: '_app-[hash].js', chunk: '_chunk-[hash].js' }`. Переименовать после сборки нельзя: куски ссылаются на вход. Вход искать по `output.kind === 'entry-point'`.
   - `PageAssetsSpec.fonts?: readonly string[]` — файлы `woff2`. Путь — `/_fonts/<хеш>-<имя>`; в тексте стилей `/_fonts/<имя>` заменяется им до подсчёта хеша стилей.
3. **`web-app/server/page-server.ts`.** Вместо трёх веток `code`/`styles`/`chunks` — `assets.files.get(pathname)`; в HTML `assets.entry` и `assets.sheet`.
4. **Пропуск выдаёт запрос страницы, а не HTML** — там же. Сейчас переход с чужого сайта приходит без cookie (`SameSite=Strict`), сервер выдаёт новый пропуск и затирает прежний: человек теряет личность.
   - HTML одинаков всем, со скриптом, cookie не ставит и не читает.
   - `POST /_guest` → 204, `no-store`: годного пропуска нет — `passes.issue(request)` и `Set-Cookie`; годный есть — без cookie. `issue` дал `undefined` — 403. Запрос своей страницы cookie несёт всегда. `GET /_guest` — 404, как прочее служебное.
   - Источник проверить первым: `gate.admit(request.headers)`, ошибка `origin` — 403 (отказ `token` не мешает). Без этого чужая форма затрёт пропуск.
   - `smallest/start-client.ts`: `admit` у `startPage` — `fetch('/_guest', { method: 'POST', signal: AbortSignal.timeout(10_000) })`; не `ok` — бросок: отказ запуска с «Повторить». Без броска страница пуста навсегда: `PageReconnector.connect()` не отказывает, а пробует без конца.
   - `Sec-Fetch-Site` не читать нигде. Учебный сервер уже устроен так, его `/_guest` не меняется.
5. **Срок входа — 90 дней:** `export const PASS_TTL_S = 90 * 24 * 60 * 60` в `page-server.ts`, рядом — «срок выбирает продукт»; cookie пропуска кончается на `; Max-Age=7776000`. При открытии не продлевать: ответ, ушедший до «Выйти», вернул бы пропуск вышедшему (D-UI-257). Чем доступ прекращается раньше срока — [таблица разбора](../pwa.md#чем-прекращается-пропуск): она идёт в гайд и D-UI-260, кода под неё в фазе нет.
6. **Учебный сервер, `web/server/`.** Страница раннера `web` остаётся прежней, меняется только web-приложение.
   - `WebAssets` получает `entry?: string` и `sheet?: string` — пути целиком. Нет — `WEB_PATHS.app`/`styles` и `no-store`, как сейчас.
   - Есть — `web-server.ts` отдаёт `code` и `styles` по ним с `immutable`, `PageShell` ставит их в разметку (поля в `PageShellSpec`).
   - Куски `_c-[hash].js` и шрифты — `immutable` у всех; `flaky` и любой ответ не 200 — `no-store`.
   - `SPLIT_NAMING.entry` → `_app-[hash].js`; `client-bundle.ts` находит вход не по имени, а по `kind`, и отдаёт его путь.
   - `web-app-product.ts` заполняет `entry` и `sheet`; `web-app-fonts.ts` даёт путь с хешем, адреса в стилях заменяет `webAppAssets`.
   - **`ReleaseWatch` убрать** — его заменяет пункт 7: `release-watch.ts` с тестом, `tellUnloaded` с тестом, `void this.who()` в `reconnector.follow`, поле `release` в `WhoAmI`, `/_me` и `OpenEntry` (там же параметр `assets`). `who()` остаётся: он говорит, кончился ли вход.
   - Вход человека (`enter` в `web-server.ts`) — `Max-Age` из того же `PASS_TTL_S`, импортом. Гость остаётся на своих 24 ч.
7. **Новый выпуск: `web-app/page-kit/page-release.ts`** — новый, зовёт его `openPage`:
   ```ts
   export const RELEASE_WAIT_MS = 10_000;
   export class PageRelease {
     constructor(spec: { ask(): Promise<number>; outdated(): void }); // ask — статус
     check(): Promise<void>; // не отклоняется; 404 — outdated(), один раз
     readonly chunk: <T>(loading: Promise<T>) => Promise<T>; // отказ — check(), дальше тот же отказ
   }
   ```
   - `ask` — `HEAD` на `script[type="module"][src]` своей страницы. **Адрес прочесть сразу в `openPage`:** скрипт лежит в `body`, и каркас снимает его вместе с разметкой (проба на этом упала). `cache: 'no-store'` (иначе за сервер ответит `immutable` из кэша), срок 10 с. Обновление — только 404; 5xx, сеть, срок и нет такого тега — нет. Вторая проверка поверх идущей не начинается.
   - Когда: `client.session()` вернулся в `online` после обрыва; отказ `load` раздела или `notes()` — оба обёрнуты в `chunk`. Не из `fault`: туда приходит и упавший экран.
   - `outdated` — `shell.outdated()`; полоса и слова в `PageFrame` уже есть.
   - Правка одних стилей имени входа не меняет, и полосы не будет: старой странице она не вредит.

## Ход 2. Установка и «Нет связи»

После хода 1 (`7a9d6a2f`…`2f7dcecb`): стенд браузерных сценариев — `web/server/smallest-stand.ts` (из `browser/` пример виден только серверами), `install` передать через него. Параметр, которого экран не объявил, клиент из адреса убирает: в сценариях — `/?page=1`. `web-modules-install.md` начат: 31 строка о пропуске и выпуске, дописать сверху установку и сменить заголовок. В цену D-UI-260 и в гайд добавить: общий код сборка держит во входе, правка любого файла меняет имена почти всех кусков, и после выкатки страница качается почти целиком (~135 КБ gzip) — один раз на выпуск.

1. **`web-app/server/page-install.ts`** — новый:
   ```ts
   export type PageInstallSpec = {
     readonly name: string;                 // до 12 знаков: подпись под значком
     readonly icon: string;                 // путь к PNG 512×512
     readonly paper: { readonly light: string; readonly dark: string }; // #rrggbb
     readonly styles: string;               // PageAssets.styles
     readonly words: { readonly offline: string; readonly opens: string; readonly retry: string };
     readonly worker?: boolean;             // false — снять у всех
   };
   export type PageInstall = { readonly head: string; readonly files: ReadonlyMap<string, PageFile> };
   export const pageInstall: (spec: PageInstallSpec) => Promise<PageInstall>;
   ```
   - Значок не PNG или не 512×512 — бросок `Значок — PNG 512×512: <путь>`. Размеры 192 и 180 — `Bun.Image`. Пути `/_icon-<размер>-<хеш исходника>.png`, `lastingFile`.
   - `/_app.webmanifest`, `application/manifest+json`, `freshFile`: `id`, `start_url`, `scope` — `/`; `lang: 'ru'`; `name` и `short_name` — `name`; `display: 'standalone'`; `background_color` и `theme_color` — `paper.light`; значки 192 и 512, каждый с `any` и отдельной записью `maskable`. **Адрес манифеста и `id` потом не менять:** это личность установленного приложения.
   - `/_sw.js`, `text/javascript; charset=utf-8`, `freshFile`: worker или, при `worker: false`, надгробие. Собирается `Bun.build` (`target: 'browser'`, `format: 'iife'`, `minify`) из `page-kit`; страница и её политика входят через `define` (`LOST_PAGE`, `LOST_POLICY`, `JSON.stringify`). Неудачная сборка — бросок, а не пустой файл.
   - `head`: `<link rel="manifest">`, `<link rel="icon">` (192), `<link rel="apple-touch-icon">` (180), два `<meta name="theme-color" media="(prefers-color-scheme: …)">`.
   - Страница «Нет связи» — HTML одной строкой: стили и скрипт внутри, значения через `Bun.escapeHTML`, `<main class="app-lost">` с `h1.dmg-say`, `p.dmg-sub`, `button.dmg-go`. Политика: `default-src 'none'; script-src '<sha256 скрипта>'; style-src '<sha256 стилей>'; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`. Хеш — от текста ровно в том виде, в каком он в HTML.
2. **`web-app/page-kit/page-worker.ts`** — решение без браузера:
   ```ts
   export const PAGE_WAIT_MS = 3_000;
   export class PageWorker {
     constructor(spec: { lost: () => Response; sleep: (ms: number) => Promise<void> });
     static takes(request: Pick<Request, 'method' | 'mode' | 'destination' | 'url'>): boolean;
     wait(): void;
     answer(load: () => Promise<Response>): Promise<Response>;
   }
   ```
   `takes` — `GET`, `navigate`, `document` и путь не с `/_`; остальное идёт мимо. Служебные адреса мимо, потому что возврат из входа несёт одноразовый код: повтор со страницы «Нет связи» отправил бы его второй раз. `answer` — сеть против 3 с; бросок, 502, 503, 504 — `lost()` (статус 503). После `wait()` один следующий ответ — без срока. **`answer` не бросает и не висит:** зависший worker быстро не снять. `caches` не использовать нигде.
3. **`web-app/page-kit/page-worker.entry.ts`** — вход worker: `install` → `skipWaiting()`; `activate` → `waitUntil(clients.claim())`; `message` → `wait()` и ответ в `ports[0]`; `fetch` → `worker.answer(() => fetch(event.request))`. **`navigationPreload` не включать:** адрес, который worker не взял, Chrome с ним запрашивает дважды — одноразовый код сгорел бы на первом запросе (проба).
4. **`web-app/page-kit/page-worker-removal.entry.ts`** — надгробие: `skipWaiting()`, затем `registration.unregister()`. Обработчика `fetch` нет, страниц не перезагружает.
5. **`web-app/page-kit/lost-page.ts`** и **`lost-page.entry.ts`** — класс `LostPage { start(); now() }` с портами `ask`, `open`, `later`. Паузы 1, 2, 4, 8, 16, 30 с, дальше по 30. Сразу — «Повторить», `online`, возврат на вкладку; вторая проба поверх идущей не начинается. `ask` — `HEAD /_sw.js`, `no-store`, срок 10 с, годен статус ниже 500. `open` — сказать worker «ждать» через `MessageChannel`, не дольше 500 мс, затем `location.reload()`.
6. **`web-app/page-kit/page-start.ts`.** В `boot` после `client.boot()` — `navigator.serviceWorker?.register('/_sw.js', { scope: '/', updateViaCache: 'none' })`, отказ молча. `.app-lost` — в `page.css`: по центру, `min-block-size: 100svh`.
7. **Оба сервера.** CSP страницы: добавить `manifest-src 'self'` и `worker-src 'self'`; остальное не трогать. `PageServerSpec.install?: PageInstall`: `head` — после стилей, `files` — рядом с `assets.files`. В `WebAssets` — `head?: string`, `files?: ReadonlyMap<string, { body; headers }>`; `webAppAssets` зовёт `pageInstall`. Нет `install` — страница как в ходе 1.
8. **Бренд.** `APP_BRAND` в `app-brand.const.ts` получает `icon` (путь от `import.meta.dir` туда не класть: файл читает и клиент; путь — в `web-app-product.ts`) и `paper: { light: '#f8fbfa', dark: '#0a1410' }`. Значок — `web-app/server/icon.png`: знак `mark` цвета `#f8fbf9` на сплошной плашке `#005f40`, знак в средних 80 %. Снять один раз своим Chrome, скрипт не хранить.
9. **`web-app/page-kit/install-offer.ts`:**
   ```ts
   export type InstallWay = 'button' | 'steps';
   export class InstallOffer {
     constructor(browser: Window);
     get way(): InstallWay | undefined;
     watch(told: () => void): void;
     ask(): Promise<void>;
   }
   ```
   - `button` — пришёл `beforeinstallprompt` и `(pointer: coarse)`: событие удержать (`preventDefault`). На компьютере не трогать: значок рисует браузер. `ask()` зовёт окно один раз, пункт уходит; новое событие вернёт его.
   - `steps` — `navigator.standalone === false` и в `userAgent` `Version/… Safari/`. `appinstalled` — пусто.
   - Создавать в конструкторе `WebAppClient`, до первого `await`: событие приходит рано. В `Shell.svelte` — свойством; `way` в `$state`, меняет `watch`.
10. **`client/Shell.svelte`.** Пункт — в меню человека, перед «Сменить права», только у вошедшего и при `way !== undefined`. `button` — `ask()`. `steps` — под пунктом абзац `p.dmg-sub` с `role="status"`, повторное нажатие прячет. Наименьшему клиенту пункта не даём: меню человека у него нет.

## Слова на экране

| Где | Слова |
|---|---|
| Меню человека (`install`) | «Добавить на главный экран» |
| iPhone, шаги (`installSteps`) | «Нажми „Поделиться“ (в новых iPhone — под „…“), затем „На экран «Домой»“ и „Добавить“.» |
| Нет связи | `offline` «Нет связи», `opens` «Откроется, когда она появится», `retry` «Повторить» — те же, что в `SHELL_WORDS` |

## Заголовки

| Ответ | `Cache-Control` |
|---|---|
| `/_app-<хеш>.js`, `/_app-<хеш>.css`, куски, `/_fonts/…`, `/_icon-…` | `public, max-age=31536000, immutable` |
| HTML, `/_me`, `/_guest`, вход и выход, `/_app.webmanifest`, `/_sw.js`, `flaky`, страница «Нет связи» | `no-store` |

## Тесты первыми

Юнит, ход 1:
- `page-files.test.ts`: заголовки обоих видов; хеш повторяем и меняется с содержимым.
- `page-assets-smallest.test.ts`: вход, стили, куски — в `files`; правка текста модуля меняет имя его куска, правка стилей — только `sheet`; шрифт отдан, и в стилях его новый адрес.
- `page-server.test.ts`: каждый путь из HTML отдаёт 200 и `immutable`; HTML — `no-store`.
- `page-release.test.ts`: 404 — сказано один раз; 200, 503, бросок — молчит, следующая проверка идёт; две разом — один запрос; отказ `chunk` доходит до места. `page-start.test.ts`: первая связь не спрашивает, возврат после обрыва — `HEAD` с `no-store`; отказ раздела и слов уведомлений — тоже; тега нет — запроса нет; скрипт снят с разметки — адрес прежний.
- `page-server.test.ts`, пропуск. HTML без cookie и с чужой cookie — без `Set-Cookie`, скрипт есть. `POST /_guest`: новичку — cookie строкой целиком, со сроком; с годным пропуском — 204 без cookie; с неизвестным — новый; `issue` дал `undefined` — 403; чужой `Origin` и без него — 403, `issue` не зван; `GET` — 404. Прежние тесты «новая вкладка», «пропуск не выдан», «годный новый не выдаётся» переписать под это. Удалённый пропуск: открытый сокет отвечает, новый — 4403.
- Учебный сервер: `client-bundle.split`, `page-shell`, `web-app-product`, `web-server*` — пути из сборки; `flaky` — `no-store`; раннер `web` прежний. `web-server.test.ts` ждал cookie входа без `Max-Age` — переписать, это решение, а не поломка.

Юнит, ход 2:
- `page-worker.test.ts`: что берёт и чего нет (`POST`, `iframe`, скрипт, `/_back?code=1`); ответ сети как есть, 302 и 404 тоже; бросок, 502–504 — «Нет связи»; сеть молчит — «Нет связи» ровно по сроку; `wait()` действует один раз.
- `lost-page.test.ts`: паузы по порядку; «Повторить» отменяет ждущую пробу; две пробы разом не идут; отказ — следующая пауза.
- `page-install.test.ts`: манифест целиком; значки нужных размеров; не тот значок — бросок; хеши в политике совпадают со скриптом и стилями страницы; в worker нет `caches` и `navigationPreload`; надгробие без `fetch`; **`/_sw.js` у worker и у надгробия — тот же адрес без хеша, `Cache-Control: no-store`, `text/javascript; charset=utf-8`**, и `page-server` отдаёт его с этими заголовками; имя с `<` экранировано.
- `page-start.test.ts`: регистрация после `boot`; `serviceWorker` нет или отказ — страница работает.
- `install-offer.test.ts`: телефон, компьютер, Safari на iPhone, браузер без `Version/`, запуск со значка (`standalone: true`), `appinstalled`, второй `ask()`.
- Каркас: у гостя пункта нет, у вошедшего есть, шаги открываются и прячутся.

Браузер — один файл, `browser/example-web-app-install.browser.test.ts`, наименьший клиент на `page-server.ts` (пункты 3 и 4 — в ходе 1, остальное — в ходе 2):
1. Открыли, worker управляет страницей, сервер остановлен → новая вкладка на `/?page=1` показывает `.app-lost`; сервер вернулся → открылась сама, адрес тот же.
2. Набрано в форме, сервер перезапущен с `worker: false`, открыта другая вкладка → набранное цело; сервер остановлен → `.app-lost` больше нет. `navigator.serviceWorker.controller` не проверять: страница регистрирует надгробие заново, и оно бывает управляющим.
3. `issue` даёт каждый раз новый пропуск. Открыли, затем пришли по ссылке со страницы на `127.0.0.1:<другой порт>` на `http://localhost:<порт>/?page=1` → экран открыт, адрес цел, `issue` зван один раз.
4. Набрано в форме, сервер перезапущен с тем же выпуском → полосы нет; с другим → «Вышло обновление», набранное цело; «Обновить» → полосы нет.

`example-web-app-smallest.browser.test.ts` перевести на новую форму `PageAssets`. Вид «Нет связи» и меню с шагами — снимками 360 и 1280, светлая и тёмная.

## Документы

- Новый лист `docs/guides/web-modules-install.md`, до 120 строк: что пишет продукт (`icon.png`, `paper`, вызов `pageInstall`, `install` у `servePage`); слова; `InstallOffer` в своём каркасе; **как снять worker** (`worker: false`, файл не удалять, держать выпусками, пока им пользуются); имя и значок потом меняются плохо; `paper` — вычисленный цвет фона страницы, взять в инструментах браузера; нужен HTTPS; сжатие — дело прокси; свой файл или чужой адрес в новой вкладке (`target="_blank"`), иначе на iPhone не вернуться; cookie входа со сроком — у нас 90 дней, срок выбирает продукт, при открытии не продлевать; **пропуска хранить у себя, а не в `Map` из примера** — он живёт до перезапуска, и 90 дней cookie тогда ничего не значат, — и уметь удалить пропуск; как прекратить доступ раньше срока (таблица разбора); **прежние файлы после выкатки не держим: открытая страница скажет «Вышло обновление»**; **адреса входа и выхода, и возврат из чужого входа тоже, — под `/_`**: их worker не берёт.
- `web-modules-leave.md`, «Сервер»: `POST /_guest` в `page-server.ts` теперь есть, добавляют остальное; `release` из ответа `/_me` убрать. `web-channel-client.md`, «Вход кончился и новый выпуск»: выпуск — `HEAD` своего входа, а не «кто я». `web-modules-server.md`, раздел 7: пропуск просит страница через `/_guest`, HTML cookie не ставит; рядом с `Map` в примере — «живёт до перезапуска, в продукте храни у себя».
- `web-modules-server.md` уже 150 строк: ссылку и новые файлы в обоих `cp` (`{page-server,page-assets,page-files,page-install,svelte-build}`) уместить заменой строк. Ссылка — и в `guides/index.md`, `web-modules.md`.
- Пути `/_app.js` и `/_app.css` в `web-channel-checks.md`, `web-channel-wire.md` относятся к раннеру `web` — сверить, не менять без нужды.
- `docs/decisions.md`, два решения. **D-UI-260:** «Файлы страницы — по хешу; пропуск выдаёт запрос страницы, а не HTML; вход — 90 дней», с ценой открытого сокета и проверкой выпуска по `HEAD`. **D-UI-261:** «Worker ничего не хранит и служебных адресов не берёт: сеть первой, без неё одна страница; снимается надгробием». Отвергнутое — из разбора. К D-UI-260: `release` в `/_me` рядом с `HEAD` — два способа об одном; прежние файлы на сервере — старая страница молча жила бы на старом коде; пересылка `<meta refresh>` по `Sec-Fetch-Site` — лишняя страница, нужен предохранитель от круга, без заголовка личность терялась бы по-прежнему. Что сломано: ничего, web-приложения не выпускались.

## Не делаем

- Чтение без сети, хранение прочитанного, очередь нажатого.
- Web Push; подсказку «поставь приложение» по случаю (решает продукт, `InstallOffer` ему годится).
- Свою кнопку «Назад», `viewport-fit=cover`, ярлыки, снимки в манифесте. Заставка у темы одна — светлая.
- Приложение на части пути: `scope` — корень, одно приложение — один адрес.
- Сжатие в `page-server.ts`; прежние файлы на сервере; закрытие открытых соединений (Ф4).

## Приёмка

`bun run check` — код 0; новый браузерный файл и `example-web-app-smallest` — одним прогоном каждый; `git grep caches -- packages/example/src/runners/web-app` без тестов — пусто.

В `debt.md` — «живой телефон», нужен адрес с HTTPS:
- iPhone: шаги совпадают со словами; пункта нет в браузере Telegram; вход цел после добавления и после закрытия приложения; без сети со второго запуска; «Назад» жестом; ссылка из Telegram; цвет полос сверху и снизу.
- Android: кнопка из меню; ссылка из чата открывает приложение; «Нет связи» при плохой сети; значок не обрезан.
- Оба: выпуск при открытом приложении; `worker: false` доходит со второго открытия.
