---
covers:
  - src/gen/gen-provider.types.ts
  - src/gen/launch-provider.types.ts
  - src/cli/launch/launch-export.ts
  - src/gen/gen-kinds*.ts
  - src/gen/gen-flags.ts
  - src/gen/cli.ts
  - src/gen/gen-error.ts
  - src/gen/project-config*.ts
  - src/gen/main.ts
  - src/gen/layout.ts
  - src/cli/provider-package.ts
  - src/cli/package-source.ts
  - src/cli/dmg-core-cli.ts
  - src/testing/example-provider/**
verified: 37789bd
---

# Расширение `gen` и `launch` пакетом-поставщиком — гайд

**Назначение:** как пакет-поставщик (UI, адаптер, размещение) добавляет свои виды заготовок в `dmg-core gen`, свои слои проекту и свои листы контура в `dmg-core launch` — снаружи `dmg-core`, только через публичные входы. Образец — фикстура `src/testing/example-provider/`: вид `example-unit` и два листа. Расширение графа и проверок — отдельный гайд ([graph-extension.md](./graph-extension.md)); пакет обычно делает и то и другое.

---

## 1. Когда применять

- Пакету нужны свои заготовки (`dmg-core gen <вид> …`): каталог и пакет единицы своего слоя — `gen` (§4).
- Пакет несёт знание о своём слое для специалистов — документами по пути, не доставкой (§3).
- Продукту на слое нужны свои листы (каналы, голос, дополнение специалиста слоя): заготовки — `launch` (§5).
- Домен модулей — не поставщик: его заготовки — виды самого `dmg-core` ([gen.md](../reference/gen.md)).

## 2. Подключение

Проект перечисляет пакеты в `.dmg/config.json`; `dmg-core` подключён всегда и в списке не перечисляется:

```json
{
  "providers": ["example-provider"],
  "layers": {
    "example-unit": { "dir": "units/{m}/src", "package": "@acme/{m}-unit" }
  }
}
```

- **Вход пакета — `<пакет>/dmg-core`.** Пакет объявляет его в `exports["./dmg-core"]`. Пакет не найден (нет входа) — отказ «пакет не найден от корня проекта» в `gen`; ничего не записано. От поставщика читаются только `gen`, `launch`, `layers` и `docs`; версия в его `package.json` не обязательна.
- **Порядок `providers` значим** — по нему идут сообщения о конфликтах и порядок видов в подсказке `gen`.
- **`layers`** — места слоёв поставщиков: `{ "<слой>": { "dir": "<шаблон с {m}>/src", "package"?: "@scope/x-{m}" } }`. Форма секции и её ограничения — [gen.md](../reference/gen.md). Те же каталоги проект передаёт проверяющему слоёв в `ArchApp.layers` ([graph-extension.md](./graph-extension.md), шаг 6; `GenLayout.layerDirs()`).

## 3. Знание пакета для специалистов

Пакет-поставщик ничего не доставляет в проект: знание о его слое лежит документами по пути.

- **Процесс** — основа пакета-потомка по [extending.md](../product/extending.md): свой файл на пути основы со строкой `**Основа:**` и только своё.
- **Навык слоя** — листы `docs/guides/` пакета и свой `docs/guides/index.md` с маршрутом; строки своих слоёв — дополнением общего блока специалистов (D-129).
- **Проект** читает реестры поставщика командой `docs` (секция `docs` конфига), как и прежде.

Пакет-поставщик в `providers` ради знания не нужен: нужен ради `gen`, `launch`, `layers` и `docs`.

Код: тип `ProviderPackage` (`dmg-core/cli`) — поиск и чтение пакета; снаружи — только тип.

## 4. `gen`: виды поставщика

### Экспорт

Вход `<пакет>/dmg-core` экспортирует именованный `gen` (не `default`):

```ts
import { GenError, type GenPlan, type GenProvider } from 'dmg-core/gen';

export const gen: GenProvider = {
  kinds: [{ name: 'example-unit', usage: '<модуль>', plan }],
};
```

Пакет без `gen` — виды не объявляет. `gen` не объект вида `{ kinds: [...] }` — ошибка поставки.

### Вид — `GenProviderKind`

| Поле | Смысл |
|---|---|
| `name` | имя вида, kebab-case (`a-z`, `0-9`, дефисы); повтор внутри пакета — ошибка |
| `usage` | аргументы вида для подсказки: `<модуль>`; пустая строка — аргументов нет |
| `plan(args, { layout })` | план файлов; `args` — позиционные аргументы после имени вида |

- **`plan` синхронный** и возвращает `GenPlan` (`{ files, edits, dependencies?, notes? }`). `Promise` вместо плана — отказ «вернул не план»; но отклонённый `Promise` — дефект поставщика, не обрабатывается ядром.
- **Флаги — у ядра.** `--write`, `--dry-run`, `--adopt` разбираются до поиска вида и не попадают в `args`; своих опций у вида нет; `--calls` — только у `gen er` ядра, `--schedule` — только у `gen job`, у вида поставщика — отказ. Лишние аргументы и их формат вид проверяет сам.
- **План применяет ядро** тем же `applyPlan`, что и для видов `dmg-core`: без `--write` — dry-run (печатает файлы, ничего не пишет), с `--write` — пишет и правит `package.json` корня по `dependencies`, `--adopt` пропускает существующие файлы («Пропущен: … (уже есть)»); существующий тест плана — тест автора, пропускается всегда («Пропущен: … (уже есть — тест автора)», [gen.md](../reference/gen.md)). Первая строка вывода — `Вид «<имя>» — <пакет>, слои: …` (без `layers` — `слои не заданы (layers в .dmg/config.json)`).
- **Ошибка ввода — `GenError`** из `dmg-core/gen`: ядро печатает «Ошибка: <текст>» и возвращает код 1, ничего не записано. `GenError` узнаётся по `name` (`GenError.is`), не по `instanceof`.
- **Признаки, не `instanceof`.** У поставщика может быть своя копия `dmg-core` (другой `node_modules`), поэтому ядро проверяет форму вида и плана по признакам, и вид не должен проверять `layout` через `instanceof`.

### Раскладка — `layout`

`GenContext.layout` — `GenLayout` проекта:

| Член | Что даёт |
|---|---|
| `layout.root` | корень проекта, как его передал вызывающий: у CLI — `'.'` (пути плана относительны каталогу запуска), в тесте — свой каталог; корневой `package.json` — `join(layout.root, 'package.json')` |
| `layout.layerNames()` | имена слоёв из `layers` в порядке конфига |
| `layout.layerDir(слой, модуль)` | каталог слоя для модуля, `{m}` подставлен; слоя нет в `layers` — `GenError` |
| `layout.layerPackage(слой, модуль)` | `{ dir, name, root }` пакета workspaces слоя; нет `package` у слоя — `undefined` |
| `layout.packageScripts(модуль)` | `scripts` для `package.json` пакета слоя: `gen.packageScripts` проекта с подставленным `{m}`, без ключа — `{ test: 'bun test --pass-with-no-tests' }`; своей константы скриптов у вида нет ([gen.md](../reference/gen.md)) |

Пути в плане — абсолютные (`join(layout.layerDir(…), …)`). Виду поставщика не нужны `gen.kernel`, `gen.assembly`, `gen.appDef`: ядро не требует их для видов поставщиков, и вид не вызывает `layout.dirs()` (он бросает при отсутствии этих ключей).

### Каталог видов и конфликты

- Виды `dmg-core` и поставщиков собираются в один каталог до разбора команды; у каждого имени — один владелец. Вид поставщика с именем вида `dmg-core` или двух поставщиков между собой — отказ «вид «x» есть у … и …» (в порядке `providers`).
- Неизвестный вид или пустая команда — подсказка: свои виды `dmg-core`, затем блок «Виды поставщиков» со строкой `<вид> <usage> — <пакет>` на вид. Без поставщиков вывод прежний.
- **Вход импортируется только в `gen` и `launch`.** Сломанный вход (не загружается, экспорт неверной формы, имя не kebab-case) ломает их с сообщением, называющим пакет.

## 5. `launch`: листы контура продукта

Пакет приносит продукту листы-заготовки данными: `dmg-core launch` планирует и создаёт их вместе с листами ядра, `launch --check` сверяет. Форма листа, подстановки и отказы — [launch.md](../reference/launch.md) § 6, исходы проверки — [launch-check.md](../reference/launch-check.md).

```ts
import type { LaunchProvider } from 'dmg-core/gen';

export const launch: LaunchProvider = {
  sheets: [
    {
      name: 'example-units',
      item: 'example',
      path: 'docs/product/about/example-units.md',
      step: 'Единицы слоя',
      required: true,
      risk: 'агент не знает, какие единицы слоя есть у продукта',
      content: '# Единицы слоя {{name}}\n\n**Назначение:** …\n\n> **Заполнить:** … — шаг «Единицы слоя» листа запуска\n\n## Листы слоя\n',
      links: [{ in: 'common', under: 'Знания проекта', line: '- [Единицы слоя]({{sheet:example-units}}) — …' }],
      mentions: [{ sheet: 'values', under: 'Листы слоя', line: '- [Ценности]({{sheet:values}}) — …' }],
    },
  ],
};
```

- **Только данные.** Функций в экспорте нет, кода проверки у поставщика нет; вход импортируют `launch`, `launch --write` и `launch --check`.
- **`step`** — имя шага листа запуска: свой шаг слой добавляет дополнением этого листа в своём пакете ([шаг процесса](../product/extending.md#шаг-процесса)); пометка «Заполнить» заготовки называет его же.
- **Лист назван строкой `links`** — в листе ядра или в своём: без неё созданный лист вне дерева документов, проверка скажет «не хватает». Лист чужого пункта (ценности ядра) заготовка называет строкой `mentions`, не ссылкой в `content`: та встанет по месту листа у продукта.
- **Свой пункт.** Листу слоя — пункт слоя: в пункте ядра `plans` он не создаётся у продукта со своей раскладкой планов.
- **Имена ядра, на которые слой вправе ссылаться,** устойчивы — их переименование в ядре ломающее. Листы (`in`, `mentions.sheet`, `{{sheet:…}}`): `entry`, `docs-index`, `contour`, `people-index`, `common`, `product-specialist`, `user-specialist`, `manager`, `product`, `values`, `personas`, `traits`, `founder`, `tech-stack`, `commands`, `roadmap`, `debt`, `discussion`, `deferred`, `decisions`, `numbering`, `instructions`. Заголовки их заготовок (`under`): «Знания проекта» — у `common`, `product-specialist`, `user-specialist`, `manager`; «Гайды» — у `docs-index`.

## 6. Образец

Фикстура `src/testing/example-provider/`:

- `package.json` — `name`, `exports["./dmg-core"]`;
- `dmg-core.ts` — `export const gen`: вид `example-unit <модуль>` создаёт `index.ts` в `layout.layerDir('example-unit', модуль)` и, если у слоя есть `package`, его `package.json` (скрипты — `layout.packageScripts`) и зависимость в `package.json` корня; нет аргумента — `GenError`;
- там же `export const launch`: лист `example-units` назван в общем блоке ядра и называет лист ценностей, лист `example-unit-rules` назван в файле первого.

Относительные импорты `../../gen/index` в фикстуре допустимы только внутри репо `dmg-core` (её `package.json` отрезает `imports` пакета); настоящий поставщик импортирует `dmg-core/gen`. Тесты образца — `src/cli/dmg-core-cli.providers.test.ts` (виды поставщика, конфликты видов), `src/gen/main.test.ts` (вид), `src/gen/gen-kinds.test.ts` (каталог видов), `src/cli/provider-package.test.ts` (форма входа), `src/cli/launch/launch-catalog.test.ts` (листы образца в каталоге).

## 7. Проверка

- В проекте-потребителе: `providers` и `layers` в `.dmg/config.json`, `bunx dmg-core gen <вид> <аргументы>` (dry-run), затем с `--write`; листы — `bunx dmg-core launch` (план), `launch --write <пункт>`, `launch --check`.
- Dry-run печатает план и ничего не пишет — сначала прочитай его.

## 8. Подводные камни

- **Асинхронный `plan`** — отказ формы; готовь данные до `plan` или читай файлы синхронно.
- **`instanceof` на `GenError`/`GenLayout`** ломается между копиями пакета — `GenError.is`, признаки.
- **Сломанный вход блокирует все виды `gen` проекта**, а не только свой: ошибка называет пакет.
- **Кэш резолвера Bun:** промах поиска входа в каталоге кэшируется на процесс — пакет, установленный после первого промаха, в том же процессе не находится; поставь пакет до запуска.
