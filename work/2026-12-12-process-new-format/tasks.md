# Задачи: «Процесс `dmg-core` в новом формате» (трек К)

Состояние работы — отметки. Вид — рефакторинг (`~/dev/kalki/u7-school/docs/product/processes/refactoring.md`): поведение кода пакета для проекта сохраняется, кроме того, что убирается решением Нурболата (роли, скилы, доставка). Масштаб — трек (`development.md` там же). Карта — `~/dev/kalki/u7-school/work/maps/legacy-process.md` (трек К; «Решения Нурболата», «Расширение основы — вводные к проектированию К», «Границы», «Модели и усилие»). Раскладка — `~/dev/kalki/u7-school/roadmap/dev-system.md` § 9. Опись — [inventory.md](./inventory.md).

Граница: правится только репо `dmg-core`; u7 и polis — только новой версией пакета. Параллельно — трек У (u7), трек UI (`dmg-ui`, идёт за решением К).

## Моделирование — `spec.md`

- [x] 1. Рамка → product (keeper — product платформы): `spec.md`; зачем (старый процесс пакета — роли `dmg-*`, `docs/process.md`, доставка `sync` — расходится с новым форматом); что обязано сохраниться (`gen`, `init --profile`, `docs`, `graph`, `query`, `oplog`; поставщики `providers` для `gen`, `layers`, `docs`; знание из ролей и `docs/process.md`, которого нет в листах `docs/`); что уходит (решения Нурболата 2, 4, 5 карты: роли, скилы, доставка, `.dmg/config.json` `roles`/`skills`, знание о Claude и pi); граница с треками У, UI, П
- [x] 2. Вопрос Нурболату: что делает polis с новой версией пакета (карта, «Границы»: polis живёт на скопированных ролях, при подъёме убирает секцию `roles`) — фиксация в рамке
- [x] 3. Утверждение по саммари → человек (2026-12-12; основа — `dmg-core`, polis не поднимает до переезда)

## Проектирование — `plan.md`

- [x] 1–3. План: раскладка, основа и дополнение, CLI без доставки, фазы → задание Fable high (tech-lead, platform-architect, keeper): [plan.md](./plan.md); возвраты keeper'у внесены в spec (критерий 5, DISC-6)
- [x] 4. Утверждение по саммари → человек: сначала по таймауту, затем **явно Нурболатом** (через координатора u7, 2026-12-12); вопрос «перевод u7 на основу» — **A** (отдельный трек карты после выпуска К; общие листы u7 до перевода не правятся, общее правится в пакете заявкой; Ф2 отдаёт таблицу для u7)

## Реализация

Гейт фазы — `flock ~/.cache/heavy-run.lock bun run check`; с Ф5 — ещё `bun run e2e`. Бриф — `briefs/<n>-<фаза>.md` в начале фазы. Критерии — номера spec § 1.

### Ф1. Правило и эталон — крит. 2, 1
- [x] Бриф → tech-lead, platform-architect (Opus high): [briefs/1-rule.md](./briefs/1-rule.md)
- [x] D-129 (вместо D-62, уточнения D-113, D-114); `docs/product/`: `index.md`, `extending.md`, `manager.md`, `people/index.md`, `people/common.md`, `people/tech-lead.md`, `processes/shared/design.md`; строки в `llms.txt`, `docs/index.md` → developer
- [x] Проверка читателем: оба примера § 3.2 во временном проекте, `docs --check` зелёный, переименованный раздел — красный → проверка, Opus high
- [x] Гейт, ревью → reviewer (Opus high), коммит

### Ф2. Основа: процессы и специалисты — крит. 1, 7

Снимок u7 — **свежий** (договорённость с треком У, согласована Нурболатом 2026-12-12): Ф1 — на `ac3beaf5e`; Ф2 — с main u7 **`7aa9f3850`** (слияние У на `71396c741`). Разметка дельты «общее / школьное / слой пакета» — `~/dev/kalki/u7-school/work/2026-12-12-legacy-u7/docs-product-delta.md` (коммит пришлёт координатор); до неё — `git diff ac3beaf5e 7aa9f3850 -- docs/product/`. Дельта задевает и листы Ф1 (`manager.md`, `people/index.md` — признаки стратегического и «Как спрашивать», `tech-lead.md` — слой UI в фазах, `design.md` — «Спайк», «Случаи» без кода): Блок «Листы Ф1 К» разметки взят в Ф1 (раунд правок по ревью); Ф2 берёт остальное.

Хвосты Ф1 для брифа Ф2: TDD (`process.md` § 1 п. 3) — в `development.md`; поле `owns` у всех специалистов основы — пусто, свои листы продукт называет в «Дополнительно к «Что правишь сам»»; «один вопрос — одна роль» (п. 1) — проверить, сказано ли в `common.md`/`development.md`. Брать добавления, помеченные У в `~/dev/kalki/u7-school/work/2026-12-12-legacy-u7/journal.md` как «общее»; помеченное «слой пакета» — сверить с навыком слоя в Ф4. Ф1 кончилась раньше снимка — написать координатору: ждать или начать Ф2 с частей, которые У не трогает.
- [x] Бриф → tech-lead: [briefs/2-base.md](./briefs/2-base.md)
- [x] Восемь процессов, одиннадцать специалистов в `docs/product/` (без школьного, без сред) → задания пачками, Sonnet medium
- [x] `u7-split.md`: «лист u7 → что остаётся в u7, что уходит треку UI» (ответ — A): [u7-split.md](./u7-split.md)
- [x] Гейт, ревью (ничего школьного, ни слова о средах, ссылки живые) → reviewer, коммит

### Ф3. Контур платформы и очереди — крит. 6, 8
- [x] Бриф → tech-lead, keeper: [briefs/3-platform.md](./briefs/3-platform.md)
- [x] `docs/product/platform/**` (keeper, platform-architect, заявка — путь нейтрален к среде), корневой `AGENTS.md`, `work/index.md`
- [x] Очереди → `docs/roadmap/` (`debt.md`, `discussion.md`, `index.md`); `debt-checker.test.ts`; ссылки; `package.json` `files` → Sonnet low
- [x] Гейт, ревью, коммит

### Ф4. Навык слоя — крит. 7, 1

Вход из Ф2: списки «Слой → Ф4» обеих пачек — [briefs/2-base.md](./briefs/2-base.md) § 13 (security-auditor, data-keeper, developer, test-designer, reviewer; `agents/common.md` «Если роль меняет код»; ID TST-05/08/09, CODE-04/05); путь кодом `docs/guides/layer-review.md` в `security-auditor.md` — превратить в ссылку.
- [x] Бриф → tech-lead: [briefs/4-layer.md](./briefs/4-layer.md); контрольные вопросы — [control-questions.md](./control-questions.md) (пишет комната брифа)
- [x] `docs/guides/index.md`, `layer-code.md`, `layer-review.md`; точечно `testing.md`, `project.md`
- [x] Чек-лист безопасности старой роли `dmg-security-auditor` (`Caller`, Policy, ER/Job, `F.sensitive`, `oplog`) — в навык слоя (в `layer-review.md` или свой лист — решает бриф); источник — u7 `docs/product/people/security-auditor.md` после трека У; специалист security-auditor основы ссылается на навык — свой лист `layer-access.md`
- [x] `control-questions.md` (~20 «как сделать X»); проверка читателем только по новым листам → Opus high: 22 из 22 по ссылкам
- [x] Гейт, ревью, коммит

### Ф5. CLI без доставки — крит. 3, 4, 8

Хвосты Ф4: `guides/project.md` § 3 — состав `check` в таблице (с `docs gen --check`) и в строке под ней расходятся — свести вместе со снятием `sync --check`; подпись `provider-extension` в `guides/index.md` и «`gen` поставщиком» в `docs/index.md` — по новому составу поставщика.

- [x] Бриф (триггер architect: форма отказа, состав API) → tech-lead, platform-architect: [briefs/5-cli.md](./briefs/5-cli.md)
- [x] Красные тесты нового поведения (отказ старого конфига, подсказка `sync`, `init` без профиля, `AGENTS.md` каркаса); характеризация есть → test-designer
- [x] Удаление по § 3.6 плана: `Delivery`, `Role`, `RoleRefs`, `Marker`, `InstructionsBlock`, `PackageSet`, `CliConfig`, `sync`, секции конфига; фикстура поставщика; `consumer-check`, `consumer-e2e`; документы с `covers:` → developer, Sonnet medium, «пачкой»
- [x] Гейт + `e2e`, ревью, коммит

### Ф6. Удаление и вход — крит. 5, 1, 8

Хвосты Ф1: одна строка входа на контур продукта (сейчас `llms.txt` и `docs/index.md` оба ведут на `docs/product/index.md`, DOC-03); `writing-docs.md` «Направления ссылок» — назвать `docs/product/`. Хвост Ф3: строка «Планы» в `llms.txt` повторяет её же в `docs/index.md` (DOC-03) — решить вместе с контуром продукта.
Хвосты Ф5: `docs/roadmap/discussion.md` (стр. 41, 47) называет `Delivery.apply` и разбор секций доставки как «Сейчас» — переписать вместе с DISC-6/10/22; `docs-format.md` строка 10 «роль и скил», строка «лист» § 1 с ролями; `scripts/docs-check.ts` `DOC_DIRS`.
Хвосты Ф4: `reference/testing.md` § 6 «Агент-исполнитель … эскалацию», `docs/index.md` шапка «для агента» — язык основы; `rules.md` TST-09 перечисляет объявленное уже, чем D-126 и `testing.md` § 3 (нет `policy`, `type`, `dependsOn`) — кандидат в обсуждение; `guides/aggregate.md` § 2 не называет тест Ar среди созданного `gen aggregate` (`gen.md` называет) — кандидат в долг.

- [x] Бриф → tech-lead: [briefs/6-removal.md](./briefs/6-removal.md)
- [x] Удалить `agents/`, `skills/`, `docs/process.md`; `llms.txt`, README, `docs/index.md`, `writing-docs.md`, `docs-format.md`, DOC-09; `docs-check.ts`, `jsdoc-check.ts`, `package.json` `files`, tarball в `consumer-e2e.sh`; DISC-6 (переписать), DISC-10, DISC-22 → Sonnet low–medium
- [x] Поиск: имён сред, каталогов, `dmg-core sync`, `roles.`, шести ролей — нет (кроме `work/`, истории `decisions.md`, текста отказа CLI)
- [x] Гейт + `e2e`, ревью, коммит

### Ф7. Выпуск `0.20.0`

Хвост Ф5: `RELEASING.md` (шаги подъёма потребителей) называет продукт-потребитель по имени — обезличить при сверке чек-листа или оставить как список потребителей репо (не поставка).
- [x] `version`, `RELEASING.md` без `dmg:sync` (обезличен), коммит релиза с «что сломано» — `ff0df67`; полный гейт: `check` 3137, `e2e`, `docs:covers --strict` — зелёные; установка из git — с локального `git+file` (после тега — повтор с `git+ssh`)
- [x] **Push и тег — только после «да» Нурболата**: ответ A (herald `q_6hf7ep8juj`); `main` и `v0.20.0` (на `35b45b4`) запушены; установка `git+ssh` — зелёная

## Приёмка

- [x] Полный гейт `bun run check`; `bun run e2e`
- [x] Ревью работы: знание ролей, `common.md`, `docs/process.md`, скила не потеряно; ссылки живые; в пакете нет знания о Claude и pi → reviewer (Opus high): принять после правок, 2 minor + 4 nit — внесены (`6634173`)
- [x] Свежий читатель без истории: контрольные вопросы Ф4 по выпущенным документам → Opus high: 23 из 24 по ссылкам, 1 неясность — внесена

## Закрытие

- [x] Знание оседает → documentalist (сверка менеджером: D-129, D-62 «Заменено», D-113/114 «Уточнено»; DISC-6 переписан, снятые названы в D-129): `decisions.md` (новое решение вместо D-62 и уточнений D-113/D-114), `discussion.md` (DISC-6, DISC-10, DISC-22 — закрыть или переписать)
- [x] Итог [summary.md](./summary.md); запрос в agora — `R-5` (коммит agora `e945c81`, не запушен)
- [x] Версия выпущена (`v0.20.0`), тег — координатору треков u7 (трек У закрыт; подъём u7 — в работе «перевод u7 на основу»)
- [ ] Фасилитация — одна на карту (в u7-school)
- [ ] Архив
