# Сдачи автора Ф7

**Назначение:** отчёты комнаты как сданы, без правок — материал фасилитации; сводка и решения по находкам — в журнале работы.

## Отчёт 1 (2026-12-14T05:01)

### Сдача Ф7 — `init --profile … --provider <пакет>`

**Статус:** готово, с одним расхождением с брифом (п. 3, ниже).

**Ветка и SHA:** `worktree-agent-a7754d75b59911a68`, HEAD `8c7e791`, 7 коммитов поверх `06ea8f8`. Копия стояла на `main` (`8b0fde9`) — перемотал на `t25-product-launch` (`git merge --ff-only`), потом `bun install`. Push и тега нет; версию, `CHANGELOG.md`, `docs/decisions.md`, `work/` не трогал.

**Гейт и e2e (HEAD `8c7e791`):**
- `flock ~/.cache/heavy-run.lock bun run check` — зелёный: 3799 pass, 0 fail (линия 3778, +21 новый тест); `docs --check` — нарушений нет (104 документа).
- `flock ~/.cache/heavy-run.lock bun run e2e` — `e2e: ok`.
- `bun run scripts/covers-check.ts --strict` — код 0.

#### По пунктам «Что сделать»

1. **Аргументы — сделано.** `--provider` повторяется, пакет дважды и флаг без `--profile` — ошибка ввода. Поле `InitArgs.providers` необязательное (нет флага — `undefined`), иначе прежние `toEqual` в `init-args.test.ts` не проходили `tsc`.
2. **Поставщик до `init` — сделано.** Поиск идёт через `ProviderPackage.find` до любой записи, с `--dry-run` тоже. Чтобы отличить «не найден» от ошибок поставки, `ProviderError.config` (единственный вызов) заменён подклассом `ProviderMissingError` с тем же текстом для `launch` и `gen`.
3. **Настройка — частично, не сошлось с брифом.**
   - `providers` пишется первой секцией `.dmg/config.json` в порядке флагов; `layers` не пишется.
   - Ветки «настройка уже есть — каталог по её `providers`» в коде нет и быть не может: `init --profile` при существующем `.dmg/config.json` и раньше отказывал коллизией (`applyPlan`: «Файлы уже существуют, ничего не записано»; тесты `project-init.test.ts` и `main.test.ts`).
   - Отдельный отказ «впиши поставщика в `providers`» не добавил: его совет привёл бы в ту же коллизию.
   - Закреплено тестом: настройка есть + `--provider` — коллизия, файл байт-в-байт. Если нужно иначе, это смена поведения `init` при существующей настройке — решение твоё.
4. **Каталог одним кодом — сделано.** Новый `src/cli/launch/launch-sources.ts` (`LaunchSources`): `catalog({ name, providers, own })` и `core(name)`. Им пользуются `LaunchCommand` (методы `provided` и `base` удалены) и `ProjectInit`; `ProjectScaffold` без переданного каталога берёт `LaunchSources.core`.
5. **После `init` со слоем — сделано**, см. стенд.
6. **Вывод — сделано.** Строки «Создан» листов поставщика идут в общем списке, «Дальше» прежняя.
7. **`launch` во входе `dmg-core/cli` — взял.** `DmgCoreCli.launch(root, argv)` — одна строка над `LaunchCommand`; `main.ts` идёт через него, тесты `main-launch.test.ts` зелёные без правок. Потребовалось: поле `PackageSource.root` и экспорт типа `DocsResult` (итог шире `CliResult`: `usage`, `out`).

**Уточнения координатора:**
- Стенд собран на `dmg-ui` `208da9c`, снимок в `~/.cache/dmg-t25/f7-dmg-ui-208da9c`; `fbe17ba` не разворачивал.
- Заголовки «Шаги» и «Вопросы шагов» названы устойчивыми в § 5 гайда, в той же строке «Имена ядра…». Новый тест в `launch-catalog.test.ts` сверяет, что оба заголовка второго уровня есть в `docs/product/processes/launch.md` и названы в гайде. Красный наблюдался. Тело гайда — 146 строк из 150.

#### Стенд со слоем `~/.cache/dmg-t25/f7-layer`

Пакеты: `bun pm pack` HEAD `8c7e791` и снимка `dmg-ui` `208da9c` (`~/.cache/dmg-t25/f7-pack/`). Шаги: `bun add` обоих → `bunx dmg-core init --profile single --provider dmg-ui` → `bun install` → `bun run docs:gen` → `bun run check` (через `flock`). Ручных правок нет.

- `init`: код 0, 45 строк «Создан» (в их числе `docs/product/path-principles.md`), «Дополнен: package.json», строка «Дальше»; «Впиши» и «По-своему» нет.
- «Основа» в созданных листах: `docs/product/index.md`, `people/index.md`, `people/common.md` и `path-principles.md` ведут на `dmg-ui`; `manager.md`, `people/product.md`, `people/user.md` — на `dmg-core`.
- `bun run check`: код 0 — `docs --check: нарушений нет (документов — 22)`, `docs gen --check: расхождений нет`, 29 pass.
- `bunx dmg-core docs --check`: `docs --check: нарушений нет (документов — 22)`, код 0.

`bunx dmg-core launch` (код 0), дословно:
```
Каркас контура: f7-layer, код серий FL
Есть — не тронут:
  entry — llms.txt
  docs-index — docs/index.md
  contour — docs/product/index.md
  people-index — docs/product/people/index.md
  common — docs/product/people/common.md
  product-specialist — docs/product/people/product.md
  user-specialist — docs/product/people/user.md
  manager — docs/product/manager.md
  product — docs/product/about/product.md
  values — docs/product/about/values.md
  personas — docs/product/about/personas/index.md
  traits — docs/product/about/personas/traits.md
  founder — docs/product/about/founder.md
  tech-stack — docs/product/about/tech-stack.md
  commands — docs/guides/commands.md
  roadmap — docs/roadmap/index.md
  debt — docs/roadmap/debt.md
  discussion — docs/roadmap/discussion.md
  deferred — docs/roadmap/deferred.md
  decisions — docs/decisions.md
  numbering — docs/guides/numbering.md
  instructions — AGENTS.md
  path-principles — docs/product/path-principles.md
```

`bunx dmg-core launch --check` (код 1), дословно:
```
launch --check: не готов — не хватает 12
Не хватает:
  шаг «Продукт» — llms.txt — заполни по пометкам «Заполнить» (строки: 3); агент не узнаёт с входа документации, что за проект
  шаг «Продукт» — docs/product/about/product.md — заполни по пометкам «Заполнить» (строки: 5, 9, 13); агент не знает, что за продукт и для кого: каждая работа начнётся с расспроса
  шаг «Ценности» — docs/product/about/values.md — заполни по пометкам «Заполнить» (строки: 5); решения принимаются без опоры: нечем сверить, чем продукт не поступится
  шаг «Персоны» — docs/product/about/personas/index.md — заполни по пометкам «Заполнить» (строки: 5); работу не на ком примерить: нет людей, от лица которых агент проверяет, нужна ли она
  шаг «Персоны» — docs/product/about/personas/traits.md — заполни по пометкам «Заполнить» (строки: 5); на спорное решение не позвать двоих с разным складом
  шаг «Персона product» — docs/product/about/founder.md — заполни по пометкам «Заполнить» (строки: 5); product спорит общими словами: некому отстоять продукт, когда владельца нет в комнате
  шаг «Стек и команды» — docs/product/about/tech-stack.md — заполни по пометкам «Заполнить» (строки: 5); агент предложит чужой стек или возьмёт то, от чего продукт отказался
  шаг «Стек и команды» — docs/guides/commands.md — заполни по пометкам «Заполнить» (строки: 14); агент проверит работу не той командой: команды проекта не названы или не сверены со скриптами
  шаг «Очереди и планы» — docs/roadmap/deferred.md — заполни по пометкам «Заполнить» (строки: 5); отложенное желание теряется или делается молча
  шаг «Очереди и планы» — docs/guides/numbering.md — заполни по пометкам «Заполнить» (строки: 13); записи реестров получат не те номера: серии проекта не названы или не подтверждены человеком
  шаг «Файл инструкций» — AGENTS.md — заполни по пометкам «Заполнить» (строки: 9, 13, 17); сессия не знает языка, данных и запретов проекта
  шаг «Каналы» — docs/product/path-principles.md — заполни по пометкам «Заполнить» (строки: 7); ux, ui и tester не знают, для кого каждый канал продукта и какой главный, а пока приложений UI нет — и в каких каналах он живёт
Позже: нет
По-своему: нет
```

#### Стенд без флага `~/.cache/dmg-t25/f7-noflag`

Те же пакеты; `init --profile single`, `bun install`, `docs:gen`, затем `providers: ["dmg-ui"]` руками. До правки настройки `docs --check` зелёный (21 документ).

`bunx dmg-core docs --check` после правки (код 1), дословно:
```
DOC-10: docs/product/index.md:3 — основа — не ближайшая: у dmg-ui есть лист на том же пути — поправь «Основу» на node_modules/dmg-ui/docs/product/index.md (extending.md, «Порядок чтения»)
DOC-10: docs/product/people/common.md:3 — основа — не ближайшая: у dmg-ui есть лист на том же пути — поправь «Основу» на node_modules/dmg-ui/docs/product/people/common.md (extending.md, «Порядок чтения»)
DOC-10: docs/product/people/index.md:3 — основа — не ближайшая: у dmg-ui есть лист на том же пути — поправь «Основу» на node_modules/dmg-ui/docs/product/people/index.md (extending.md, «Порядок чтения»)
docs --check: нарушений — 3
```
`launch` там же: «Будет создан: path-principles — docs/product/path-principles.md» и «Впиши: docs/product/index.md: - [Принципы пути](./path-principles.md) — ведёшь путь человека или экран: каналы продукта и свои принципы пути».

Логи обоих стендов — `~/.cache/dmg-t25/logs/f7-*.log`.

#### Тесты

Изменённых и удалённых нет, только добавленные; красный наблюдался у каждого, кроме характеризации коллизии (зелёная сразу — поведение прежнее).

- `init-args.test.ts` — повтор флага и порядок, без профиля, без значения, пакет дважды.
- `project-init.test.ts`, describe «поставщики слоя»:
  - на фикстуре `example-provider`: листы созданы, строки `links` и `mentions` в файлах, «Впиши» пусто;
  - `providers` в настройке для `single` и `monorepo`;
  - «Основа» на собранном в тесте `acme-ui` с листом на пути общего блока;
  - dry-run; не установлен (с dry-run и без); вход не той формы; настройка уже есть.
- `main-init-provider.test.ts` (новый, сквозной через `main.ts`): `init --provider` → `docs gen` → `docs --check` без `DOC-` → `launch` без «Будет создан», «Впиши», «По-своему» → `launch --check` только «Заполнить»; плюс dry-run, не установлен, отказ поставки, `--provider` без `--profile`.
- `dmg-core-cli.test.ts` — `launch` как API; `launch-catalog.test.ts` — страж заголовков.

**Один профиль в сквозном тесте:** листы и «Основа» идут из `LaunchCatalog`, который профиля не получает (`ProjectScaffold.sheets()` раскладку не читает); `providers` пишет общий для профилей `ProjectFiles.root()` — это покрыто `it.each` по обоим профилям.

**Два вопроса сдачи:** крайние случаи — закрыты перечисленным выше; два поставщика с листом на одном пути у `init` отдельно не проверял, это тот же код `LaunchSources`, покрытый тестами `launch`. Лишних тестов не вижу.

#### Документы

`bun run docs:impact <пути>` назвал пять: `guides/project.md`, `guides/provider-extension.md`, `reference/gen.md`, `reference/launch.md`, `reference/launch-check.md`. Поиск по признакам: `init --profile`, `--provider`, `providers`, `DOC-10`, «Основа» рядом с «заготов» (`git grep` по `docs`, `src`, `README.md`, `llms.txt`).

Обновлено:
- `docs/reference/gen.md` — абзац о каркасе: флаги, `providers`, отказ, ошибки ввода.
- `docs/reference/launch.md` — § 1: `init` с `--provider` и новый пункт «Поставщик добавлен после каркаса» с формой сообщения DOC-10; строка `{{base}}` в § 6.
- `docs/guides/project.md` — § 2 (команда и порядок), строки настройки и листов контура в § 3.
- `docs/guides/provider-extension.md` — § 2, § 5 (с первого дня, кто импортирует вход, устойчивые заголовки), § 4 (где импортируется вход), § 7 (проверка нового продукта со слоем).
- `README.md` — быстрый старт со слоем, строка `dmg-core/cli`.
- `docs/product/processes/launch.md` — шаг 1 «Каркас», в той же строке; сверх одной фразы брифа добавил скобку о слое, вписанном позже (DOC-10), — бриф просил назвать это и в шаге.
- `docs/reference/launch-check.md` — текст не затронут, поставлен `verified: 3ffd1df`.
- `USAGE` в `main.ts`; JSDoc `DmgCoreCli`, `ProjectInit`, `ProjectScaffold`, `ProjectFiles`, `LaunchCommand`.

Найдено и оставлено: `docs/product/extending.md:55` (утверждение об «Основе» осталось верным), `docs/guides/app.md:26` (о сборке, не о листах).

#### Что сочинено мной

- Отказ: `Ошибка: поставщик «<пакет>» не установлен: поставь его до init — bun add <пакет>` — слова брифа, имя в ёлочках, без бэктиков, как в остальных сообщениях CLI.
- `Поставщик «<пакет>» указан дважды`.
- `--name, --provider и --dry-run — только вместе с --profile` — прежнее сообщение с добавленным флагом.
- Имена `LaunchSources` и `ProviderMissingError`; тексты документов.

#### Сомнения и хвосты

- **Порядок отказов.** Каталог собирается до проверки имени проекта, поэтому при неверном имени и неустановленном поставщике первым придёт отказ о поставщике. Записи нет в обоих случаях.
- **`verified: 3ffd1df`** в `launch-check.md` переживёт слияние перемоткой или merge; при squash или rebase `docs:covers` скажет «нет коммита» — тогда поставь SHA заново.
- **JSDoc `ProjectInit`** сжат до шести строк: ушли слова «индексы `work/` не трогаются» и «в их числе `AGENTS.md`»; поведение держат тесты.
- **Общий блок** говорит «git — только чтение», бриф велит коммитить — шёл по брифу.
- **Вне стендов:** при пересборке стенда выполнил `rm -rf ~/.bun/install/cache/dmg-core@*` (кэш установки bun, восстанавливается сам), чтобы исключить старый tarball. Это вне каталогов задачи; нужным не оказалось.

#### Вопросы

1. П. 3: оставить коллизию при существующей настройке, как сейчас, или менять поведение `init`?
2. Отказы поставки и каталога у `init` печатаются без префикса «Ошибка:», как у `launch` и `gen`, а «не установлен» — с префиксом (это `GenError`). Устраивает?

## Отчёт 2 (2026-12-14T05:11)

### Сдача правок ревью Ф7

**SHA и ветка:** `2534e69` на `worktree-agent-a7754d75b59911a68` — два коммита поверх `8c7e791`: `11b3f42` (код и тесты), `2534e69` (документы). Push нет.

**Гейт (на `2534e69`):**
- `flock ~/.cache/heavy-run.lock bun run check` — зелёный: 3806 pass, 0 fail (+7 к 3799); `docs --check` — нарушений нет (104 документа).
- `flock ~/.cache/heavy-run.lock bun run e2e` — `e2e: ok` (тронут `ProjectInit`).
- `covers-check.ts --strict` — код 0.

**По пунктам:**

1. **Сделано.** `ProviderMissingError` несёт `installed`: пакет лежит в `node_modules` корня проекта или каталога над ним, а входа `<пакет>/dmg-core` нет. `ProjectInit` по нему выбирает текст отказа. Тексты `launch` и `gen` не изменились: прежние тесты на них (`main-launch.test.ts`, `dmg-core-cli.providers.test.ts`, `provider-package.test.ts`) зелёные без правок, плюс новый тест закрепляет тот же текст для случая «пакет есть, входа нет». Тесты на оба случая — на трёх уровнях: `ProviderPackage` (обычное и scoped-имя), `ProjectInit` (`acme-lib` и `dmg-core`), через `main.ts` (`--provider dmg-core`).
2. **Сделано.** Тест в `main-init-provider.test.ts`: поставщик с листом `values` → код 1, stderr `лист «values» объявлен дважды: dmg-core и acme-ui`, stdout пуст, файлов нет. Мутацию проверил: без ветки `LaunchCatalogError` в `failure()` тест красный.
3. **Сделано.** `LaunchResult` — псевдоним итога команды в `dmg-core-cli.ts`, JSDoc с договором печати; `DmgCoreCli.launch` возвращает его. Из `src/cli/index.ts` `DocsResult` убран, экспортируется `LaunchResult`. README — по новому имени; в справочниках `DocsResult` не упоминался (`git grep DocsResult -- docs README.md llms.txt`).
4. **Сделано.** `--provider ''` — ошибка ввода `У --provider нет значения`; тест в `init-args.test.ts`. Проверка только у `--provider`, остальные флаги не трогал.
5. **Сделано.** Оба отказа с прописной.

**Новые тексты отказов дословно** (в stderr с префиксом `Ошибка: `):
- `Поставщик «<пакет>» не установлен: поставь его до init — bun add <пакет>`
- `У пакета «<пакет>» нет входа <пакет>/dmg-core — это не поставщик`
- `У --provider нет значения` (пустое значение — тот же текст, что у флага без значения)

**Тесты:** из прежних изменены только два моих теста этой же фазы — ожидаемый текст «не установлен» с прописной (`project-init.test.ts`, `main-init-provider.test.ts`), и в тесте `launch` в `dmg-core-cli.test.ts` переменная типизирована `LaunchResult`. Удалённых нет.

**Документы:** `docs/reference/gen.md` (оба отказа дословно, пустое значение), `docs/guides/provider-extension.md` § 2 и `docs/guides/project.md` § 2 (два случая), `README.md` (`LaunchResult`). Тело гайда поставщика — 146 строк из 150.

Стенды `~/.cache/dmg-t25/f7-layer` и `f7-noflag` не пересобирал: они на пакете `8c7e791`, правки ревью касаются только отказов и имени типа.
