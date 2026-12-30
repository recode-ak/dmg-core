# Свежий читатель: `single`, канал — страница

Сборки: ядро `c5036a69`, `dmg-ui` `5baf8ad0`. Sonnet medium, 2026-12-30.

**Решение координатора: приёмка пункта закрыта.** Пустой каталог → домен, четыре UC, экран, `check` — код 0; повторил сам. В журнале его 48 вызовов чтения `.ts` пакетов нет. Правки ядра сработали с первого раза. Трудности — листы `dmg-ui`, выпуск ядра не держат: DISC-UI-116 там же.

---

## 1. Что сделано

Проект `@acme/clinic` лежит в `/tmp/claude-1000/s/005127279682/scratchpad/reader/clinic`, не закоммичен (сделан только `git init`).

- Профиль `single` на `dmg-core` 0.35.0 и `dmg-ui` 0.66.0, канал `web`.
- Модуль `visits`, агрегат `appointment`: имя пациента (`F.sensitive`, обрезка пробелов, не пустое), состояния `booked` и `cancelled`, переход `cancel` с отказом `APPOINTMENT_ALREADY_CANCELLED`.
- UC `create`, `cancel`, `list`, `get`; выборка `findAll` в порту, JSON-репозитории и фейке.
- Экран `appointmentList` (два списка, форма записи, отмена из строки), код экрана, представление `web`, приложение UI `src/runners/web/clinic-web.ui-app.ts`, тест кода экрана.

Последний `bun run check` — код 0:

```
docs:check     | docs --check: нарушений нет (документов — 24)
docs:gen:check | docs gen --check: расхождений нет (файлов — 12)
lint           | Checked 59 files in 98ms. No fixes applied.
arch:check     | arch:check: нарушений нет
test           |  45 pass, 0 fail, 93 expect() calls (10 files)
tslint         | Done in 1.15s
```

`bun run arch:check --strict` тоже без нарушений. Через CLI проверено: запись «  Анна  » обрезается до «Анна»; имя из пробелов даёт `INPUT_VALIDATION`; повторная отмена даёт `APPOINTMENT_ALREADY_CANCELLED`; `get` и `list` отдают запись.

## 2. Трудности, по важности

**1. Тест кода экрана: API `RuntimeKit` в md не описан.** `reference/testing.md` требует тест на `RuntimeKit`. `story-screen-notification-run.md` § 9 называет «`open` экрана, `act` действия, вход UC в `ucs.calls`», а за образцом отсылает в `profile-summary.scode.test.ts` (запрещён). Не описаны конструктор, где лежат `open` и `act` и их аргументы. Подбирал по отказам, 7 итераций:
- `TypeError: kit.open is not a function` (помогло `kit.runtime.open`);
- `TypeError: Cannot destructure property 'context' from null or undefined value` и `TS2554: Expected 2 arguments, but got 1.`;
- `TS2739: Type 'UiSetDef<"clinicUi">' is missing the following properties from type 'AnyUiAppDef': set, channel, stories, notifications, entries` (в рантайме `undefined is not an object (evaluating 'set.name')`);
- `TS2739: Type '{}' is missing the following properties from type 'OpenOptions': context, trace`;
- `Type '{}' is missing ... from type 'Place': locale, timeZone`, следом `delegate, readOnly`;
- `TS2554: Expected 1 arguments, but got 2.` на `act`, затем `missing ... from type 'ActRequest': revision, trace`. При неверном вызове `act` тест не упал на самом вызове: команды просто не оказалось в `ucs.calls`.

Типы `tsc` помогли все; без них было бы не пройти.

**2. UI-30 против этого же теста.** Для `AppCodeLoaders` нужно приложение UI, а оно лежит в `runners/`: `UI-30: src/frontend/visits/logic/appointments/appointment-list.scode.test.ts (fe-logic) импортирует файл вне слоёв: ../../../../runners/web/clinic-web.ui-app`. Отказ понятен. Выход нашёл догадкой: объявить своё `UiAppDef` прямо в тесте. Ни один лист этого не говорит.

**3. Представление страницы: как вывести данные, не описано.** `gen` создаёт `PagePresenter.for(Def, () => Def.label)` с комментарием «подпись — название из описания». Что получает и возвращает второй аргумент, в md не нашёл (гайды `web-channel*`, `channel-package-view`, `naming`, `decisions` по поиску). Я угадал `({ data }) => string`. `tsc`: `TS18048: 'data' is possibly 'undefined'`. То, что строка — это тело под уже выведенным заголовком, выяснилось только прогоном `PageRenderer`: заголовок «Приёмы» задвоился, из-за «подписи» в комментарии шаблона я добавил его сам. Метод `render` тоже не угадывается (`render is not a function`, нужен `screen(view)`; имя я узнал рефлексией прототипа).

**4. Приложение UI и граф.** `single-project.md` даёт `apps: []` и не показывает, что туда класть при появлении приложения. Я взял форму из строки `naming.md` «`apps[].app`» (она, видимо, про поставщика канала) и получил `TS2353: ... 'app' does not exist in type 'AnyUiAppDef'`, а в рантайме `docs:gen` и `arch:check` падали стеком `TypeError: Object.entries requires that input parameter not be null or undefined` (`ui-story-entries.ts`) без слова про `apps`. Ещё `entries` требует `label` и `description` (`missing ... from type 'EntrySpec'`), а в пересказе гайда это только `entries.start.address`.

**5. `visible: true` у UC.** `UI-12: clinicUi/visits/appointmentList вызывает UC clinic/visits/list, не предназначенный человеку (visible: false)` (3 шт.). Отказ помог сразу. Но `gen uc` этого поля не пишет, в списке «Заполнить» `use-case.md` его нет, `single-project*.md` молчат. В `story-screen-notification.md` оно мелькает только в разделе про действия уведомления.

**6. Доступность строки.** Доступность действия строки задаётся «у действия целиком», а «отменить» нужно только у записанных. Пришлось делить `data` на `booked` и `cancelled`. Это ограничение; готового приёма в прочитанном не нашёл.

**7. Мелкие догадки.**
- Как «остаться на экране» в `done`: `TS2339: Property 'address' does not exist on type 'StepContext<...>'`. Правильно `Screen.at({})`, это есть в `story-screen-notification.md`.
- Данные экрана: я импортировал `AppointmentState` из `contract.ts` и получил `SyntaxError: Export named 'AppointmentState' not found`. Моя ошибка (шапка контракта прямо говорит, что схемы entity туда не входят), но гайды UI не говорят, чем тогда описывать поля `data`. Описал заново через `F.*`.

**Расхождение с процессом.** `entry.md` (его требует читать созданный `AGENTS.md`) говорит: без меток запуска работа не заводится, «начни с запуска проекта». `project.md` и `single-project.md` при этом ведут прямо к `gen`, а `single-project.md` пишет, что запуск подключению не нужен. Я шёл по гайдам, записи в `work/` не заводил.

## 3. Что оказалось понятным сразу

- `bun add`, `init --profile single --provider dmg-ui`, `bun install`, `docs:gen`, `check`: зелёный с первой попытки, предупреждения `MAN-01` совпали с обещанными.
- `gen module`, `gen aggregate`, `gen uc` и их подсказки (куда экспортировать, что `list` пуст, где выборка).
- Домен и прикладной слой целиком позеленели с первого `check`: гайды `aggregate`, `state` (пример обрезки пробелов сработал как есть), `use-case`, `repo-contract`.
- Подключение слоёв `dmg-ui` по `single-project.md`, шаг 2: зелёный с первого раза.
- `gen ui-module` и `gen story`.

## 4. Листы по порядку

`dmg-core`: `llms.txt`, `README.md`, `docs/index.md`, `docs/product/entry.md`, `guides/index.md` (начало), `guides/project.md`.
`dmg-ui`: `llms.txt`, `guides/single-project.md`, `single-project-screen.md`.
`dmg-core`: `guides/aggregate.md`, `use-case.md`, `state.md`, `errors.md`, `reference/repo-contract.md`, `reference/oplog.md` § 2.
`dmg-ui`: `guides/story-screen-notification.md` (строки 1–150), `gen-kinds.md`, `web-channel.md` (начало), `story-screen-notification-project.md`, `web-channel-contract.md` § 3, `reference/testing.md` (строки 1–90), `story-screen-notification-run.md` § 9; остальное — точечным поиском по `*.md`.

## 5. Запрещённое

Файлы `.ts`, `.tsx`, `.d.ts` внутри пакетов не открывал и по ним не искал. Оговорки:
- Bun и стеки ошибок сами напечатали фрагменты исходников пакетов: несколько строк `ui-story-entries.ts` (72–77) и `ui-ids.ts` (27–32), плюс пути в стеках.
- В рантайме один раз вывел имена методов прототипа `PageRenderer` (рефлексия, не чтение файла).
- Временный скрипт правок `clinic-edit.py` положил в `reader/`, на уровень выше своего каталога, и удалил. Соседний `school` и сеть не трогал.

## 6. Не сделано и не проверено

- Браузер, сервер и сборка страницы не запускались (по условию).
- `PageGraphProvider` с маршрутами не подключён, поэтому правила `PG-NN` не проверялись.
- У экрана нет `examples` и снимка `ExamplePreview`, хотя `testing.md` считает снимок владельцем текста.
- Тест экрана покрывает только открытие и отмену; запись через форму и отказ `ALREADY_CANCELLED` на экране не проверены.
- Заглушки `AGENTS.md`, листов продукта и `TODO` каркаса про роли и резолвер пользователей не заполнены; модуля пользователей нет, приёмы видит любой пользователь.
