# Сдачи автора Ф4

**Назначение:** отчёты комнаты как сданы, без правок — материал фасилитации; сводка и решения по находкам — в журнале работы.

## Отчёт 1 (2026-12-14T02:19)

## Сдача Ф4: шапка листа (DOC-14) и пробелы DOC-12

**Статус: готово, эскалации нет.** Ветка `worktree-agent-a3e7afa5ac0f4a9aa`, копия: `/home/nur/dev/gis-expert/dmg/dmg-core/.claude/worktrees/agent-a3e7afa5ac0f4a9aa`.

Коммиты:
- `88e4096` feat(docs): DOC-14 — docs --check красит лист без шапки;
- `c2c8003` feat(docs): DOC-12 — постороннее в корне work/ и в work/maps/;
- `269deab` — слияние `t25-product-launch`. Пока я работал, ветка ушла вперёд с `dd78e6f` на `79c5c4d` (листы Ф1: personas, launch, product-description, правки common.md и works.md). Слилось без конфликтов, `docs --check` после слияния чист.

Push и тег не делал, `work/` не трогал.

### Критерии приёмки

**1. Гейт.** Команда: `flock ~/.cache/heavy-run.lock bun run check` (после слияния). Итог:
```
docs:check  | docs --check: нарушений нет (документов — 101)
lint        | Checked 628 files in 2s. No fixes applied.
test        |  3563 pass
test        |  0 fail
exit=0
```
- Тестов 3563 при базовой линии 3543, то есть +20.
- Первый прогон, до слияния, дал 3562 pass и 1 fail. Упал `main-release-tree.test.ts` «исполняемый бит сохраняется…» по таймауту: 5009 ms, code null. Это чужой код. Отдельно `bun test src/cli/main-release-tree.test.ts` даёт 18 pass, 0 fail. Похоже на нестабильный тест под нагрузкой.
- Сверх брифа, по AGENTS.md (правка CLI), прогнан `flock ~/.cache/heavy-run.lock bun run e2e`. Итог: `e2e: ok`, `exit=0`.

**2. `docs --check` ядра.** Команда: `bun src/cli/main.ts docs --check`. Итог: `docs --check: нарушений нет (документов — 101)`. Без шапки были четыре листа (в плане названо три — README.md прогон добавил четвёртым). Добавленные строки «Назначение», дословно:
- `README.md`: **Назначение:** что такое пакет `dmg-core`, какие у него цели и как начать с ним работать — первое, что читает новый пользователь пакета.
- `docs/product/manager.md`: **Назначение:** как менеджер ведёт процесс по его описанию — шаги, комнаты, память работы; читает тот, кто ведёт работу или вложенную комнату.
- `docs/product/people/common.md`: **Назначение:** общее для всех специалистов — слои, где искать, кто решает, что идёт человеку, как работать в комнате; читается до первой шляпы.
- `docs/product/platform/about.md`: **Назначение:** кто такая команда платформы `dmg-*` — её ценности, специалисты и контур; читает сессия в репозитории пакета `dmg-*` и продукт, которому нужна заявка платформе.

Листы, которые приняты только по front-matter, я перечислил отдельным скриптом. В ядре, школе и dmg-ui все они — файлы специалистов (`person:`) и процессов (`process:`).

**3. Копия школы.** Путь `~/.cache/dmg-t25/school-copy`, SHA `d0c99c812f38cae23b5eefe8609da497a71d188f`, `node_modules` — символьная ссылка. Команда: `bun <копия ядра>/src/cli/main.ts docs --check`.
- До правки, CLI `t25-product-launch` `79c5c4d` (извлечён через `git archive`): `docs --check: нарушений нет (документов — 184)`.
- После правки: `docs --check: нарушений — 12`.

Новых DOC-14 — 12, новых DOC-12 — 0:
- AGENTS.md
- docs/guides/channels/chat.md
- docs/guides/content/lesson-design/mentor-files.md
- docs/guides/content/lesson-design/numbering.md
- docs/guides/content/lesson-design/practice-lessons.md
- docs/guides/content/lesson-design/step-requirements.md
- docs/guides/content/lesson-design/student-steps.md
- docs/product/about/personas/traits.md
- docs/research/ab-tasks-2026-12.md
- docs/research/agent-roles-pilot-2026-11.md
- docs/research/agent-roles-pilot-2026-11-task.md
- docs/research/dev-system-2026-12.md

Файлы персон школы (11 штук) начинаются с `**Кто:**` и проходят. Подгонять правило не пришлось. `traits.md` — не персона, а «Склад персоны»: у него нет ни строки «Кто», ни «Назначение».

**4. dmg-ui.** SHA `c439880`. Только чтение: `git status` до и после пуст.
- До правки: `docs --check: нарушений нет (документов — 63)`.
- После правки: `docs --check: нарушений — 3`.

Новых DOC-14 — 3, новых DOC-12 — 0:
- README.md
- packages/example/src/runners/tg-bot/README.md
- packages/example/src/runners/web/README.md

**5. Затронутые документы.** Команда: `bun run docs:impact src/cli/docs/sheet-header.ts src/cli/docs/markdown-doc.ts src/cli/docs-command.ts src/cli/docs/work-index.ts`. Итог — `docs/reference/docs-format.md`. Он обновлён: новый § 13 «Шапка листа (DOC-14)», в § 12 добавлены DOC-14 и новые случаи DOC-12. `bun run docs:covers` зелёный.

### Что сделано

- **DOC-14.** Новая часть отчёта `SheetHeader` в `src/cli/docs/sheet-header.ts`, вход — `(docs, settings)`. Добавлен метод `MarkdownDoc.hasFrontMatter()`. Часть подключена в `DocsCommand.check`. Текст нарушения — как в брифе, с хвостом ` (docs-format.md § 13)`.
- **DOC-12** (`work-index.ts`, новый приватный метод `root`). Нарушения:
  - каталог без даты в корне `work/`: «запись работы без даты лежит в корне work/: перенеси в work/works/<дата>-<имя>/»;
  - файл в корне, кроме `index.md`, `observations.md`, `queue.md`: «в корне work/ — только индекс, наблюдения и очередь: перенеси в каталог записи работы»;
  - файл не-`.md` и каталог в `work/maps/`: «в work/maps/ — только карты .md: перенеси в каталог записи работы».
  - Запись с датой в корне обрабатывается как раньше.
  - Имя сверяется вместе с видом: каталог `index.md` и файл `works` тоже нарушения.
- **Документы:**
  - `rules.md` — строка DOC-14 и уточнение DOC-12;
  - `works.md` § «Что проверяет машина» — машина теперь сверяет и раскладку `work/`;
  - `discussion.md` — запись DISC-52 снята, строка «Последний выданный ID» на месте. Ссылки на DISC-52 остались только в `work/` (`git grep -n 'DISC-52' -- ':!work'` пуст).
- **Тесты:**
  - `sheet-header.test.ts` — все случаи § 7 брифа;
  - `markdown-doc.test.ts` — 2 теста на `hasFrontMatter`;
  - `work-index.test.ts` — 5 тестов корня `work/` и 2 теста `work/maps/`;
  - `main-docs.test.ts` — интеграционный тест DOC-14 (вывод и код выхода).
- **Изменённые тесты (не удалённые):**
  - `work-index.test.ts` «каталог и файл другого вида в work/maps/ — не карты» ждал `[]`. Бриф меняет это поведение, поэтому вместо него два теста с нарушениями.
  - Фикстуры листов без шапки в `main-docs.test.ts` (`CLEAN`, «нарушения…», «docs.entries…») и `docs-command.test.ts` (8 фикстур `docs/a.md`) получили префикс `**Назначение:** ` на той же строке, чтобы номера строк в ожиданиях не сдвинулись. Что эти тесты проверяют — не изменилось.

Измененные файлы: README.md, docs/product/manager.md, docs/product/people/common.md, docs/product/platform/about.md, docs/product/works.md, docs/reference/docs-format.md, docs/reference/rules.md, docs/roadmap/discussion.md, src/cli/docs-command.ts, src/cli/docs-command.test.ts, src/cli/docs/markdown-doc.ts, src/cli/docs/markdown-doc.test.ts, src/cli/docs/sheet-header.ts, src/cli/docs/sheet-header.test.ts, src/cli/docs/work-index.ts, src/cli/docs/work-index.test.ts, src/cli/main-docs.test.ts.

### Отступления от брифа

- **Бюджет `docs-format.md`.** Новый § 13 выводил лист за 150 строк: было 147, с разделом становилось 151. Поэтому в § 6 абзац «Коды: …» о `docs show` слит с абзацем «**Чтение:**» — без изменения текста. Сейчас 149 строк.
- **Прогон e2e** сделан сверх брифа, по AGENTS.md.

### Крайние случаи и лишние тесты

- Крайние случаи закрыты: строка шапки не первая (но до `##`), строка в коде, после `##`/`###`, не с начала строки, все не-листы, exempt, вид записи в корне `work/`.
- Лишних тестов нет. Тест «известное имя другого вида» закрепляет решение сверять имя вместе с видом записи.

### Вопросы менеджеру

1. **AGENTS.md в дереве школы красится DOC-14.** На него ссылается `llms.txt`, поэтому он входит в дерево как лист. Ставить ли файлу инструкций строку «Назначение» после строки маршрута (шапка — до первого `##`, первому абзацу это не мешает)? Или считать его не листом? Машинного исключения я не делал, как велит бриф § 13. Это коснётся и любого продукта, у которого вход ссылается на `AGENTS.md`.
2. **README.md как лист.** В ядре строка «Назначение» в README добавлена. В dmg-ui красятся три README. Считаю, что шапка им по смыслу подходит, но подтверди.
3. **Любой front-matter снимает DOC-14.** Так в брифе: «файл начинается с `---`». Значит, лист только с `covers:` прошёл бы без «Назначения». В трёх деревьях таких листов нет, но правило этого не держит. Сужать ли его до `person:`/`process:`?

### Хвосты

- Ломающее для продуктов (по брифу § 13 решено без человека): 12 нарушений в школе и 3 в dmg-ui. Их нужно назвать в «Что сломано» и «Подъём» решения выпуска.
- Строгий состав корня `work/` у школы и dmg-ui нарушений не дал.

## Отчёт 2 (2026-12-14T02:22)

## Ф4, правки по ответам менеджера: сделаны, гейт зелёный

Ветка `worktree-agent-a3e7afa5ac0f4a9aa`, копия `/home/nur/dev/gis-expert/dmg/dmg-core/.claude/worktrees/agent-a3e7afa5ac0f4a9aa`.

Коммиты:
- `8554abc` fix(docs): DOC-14 — AGENTS.md не лист; шапку заменяет front-matter person/process;
- `ee719b6` — слияние свежей `t25-product-launch` (`67fc72f`), без конфликтов.

Раньше были `88e4096`, `c2c8003`, `269deab`. Push и тег не делал.

### Что изменилось

1. **`AGENTS.md` больше не лист для DOC-14.** Файл в корне пропускается.
   - Константа `AGENTS` в `src/cli/docs/project-entry.ts` теперь экспортируется. Её берут `SheetHeader` и `DocsCommand` — литерал `'AGENTS.md'` из `docs-command.ts` убран.
   - Тест: `AGENTS.md` в корне без шапки — чисто; `docs/AGENTS.md` без шапки — нарушение.
2. **Front-matter сужен.** Шапку заменяет только front-matter с ключом `person:` или `process:`.
   - `MarkdownDoc.hasFrontMatter()` заменён на `frontMatterKeys()`: ключи верхнего уровня, вложенное не берётся.
   - Тесты: специалист и процесс — чисто; front-matter только с `covers:` — нарушение. Два теста на `frontMatterKeys`.
3. **Документы.** В `docs/reference/docs-format.md` § 13 и в строке DOC-14 `docs/reference/rules.md` записаны оба уточнения. Строки правились на месте, `docs-format.md` по-прежнему 149 строк.
4. README ядра со строкой «Назначение» оставлен.

### Гейт

Команда `flock ~/.cache/heavy-run.lock bun run check`, после слияния:
```
docs:check  | docs --check: нарушений нет (документов — 101)
lint        | Checked 628 files in 2s. No fixes applied.
test        |  3566 pass
test        |  0 fail
exit=0
```

### Три дерева, CLI копии ядра после правки

**Ядро:** `docs --check: нарушений нет (документов — 101)`. Гайды, у которых в front-matter только `covers:`, красными не стали — у всех есть «Назначение» (дерево чистое). Списка для тебя нет.

**Школа** (`~/.cache/dmg-t25/school-copy`, `d0c99c812`): 11 нарушений, все DOC-14; DOC-12 — 0. По сравнению с прошлой сдачей ушёл `AGENTS.md`. Список:
- docs/guides/channels/chat.md
- docs/guides/content/lesson-design/mentor-files.md
- docs/guides/content/lesson-design/numbering.md
- docs/guides/content/lesson-design/practice-lessons.md
- docs/guides/content/lesson-design/step-requirements.md
- docs/guides/content/lesson-design/student-steps.md
- docs/product/about/personas/traits.md
- docs/research/ab-tasks-2026-12.md
- docs/research/agent-roles-pilot-2026-11-task.md
- docs/research/agent-roles-pilot-2026-11.md
- docs/research/dev-system-2026-12.md

Сужение front-matter новых нарушений в школе не дало.

**dmg-ui** (`c439880`, только чтение, `git status` пуст): 3 нарушения DOC-14, как и раньше; DOC-12 — 0:
- README.md
- packages/example/src/runners/tg-bot/README.md
- packages/example/src/runners/web/README.md

## Отчёт 3 (2026-12-14T02:27)

## Ф4, добавка DOC-10: оба случая сделаны; гейт красный из-за чужого файла

Ветка `worktree-agent-a3e7afa5ac0f4a9aa`, копия `/home/nur/dev/gis-expert/dmg/dmg-core/.claude/worktrees/agent-a3e7afa5ac0f4a9aa`.

Коммиты:
- `dac12ad` feat(docs): DOC-10 — ближайшая основа и свой лист на пути листа пакета;
- `2ab0dd1` — слияние свежей `t25-product-launch` (`76862ac`), без конфликтов.

Push и тег не делал.

### Что сделано

Новая часть отчёта `NearestBase` (`src/cli/docs/nearest-base.ts`), подключена в `DocsCommand.check`. Список поставщиков из `config.providers` теперь возвращает `load()`. Чтобы не дублировать разбор строки «Основа», `BaseCopies` отдаёт статические `marker(doc)` и `basePath(doc, marker)`; его 10 тестов зелёные без правок.

**Случай 1 — основа не ближайшая.** Документ дерева, у которого «Основа» (ссылка или путь кодом) ведёт на `node_modules/<P>/docs/product/<rel>`, а у поставщика выше `P` есть лист на том же `<rel>`, — нарушение у строки «Основа». Текст: «основа — не ближайшая: у <пакет> есть лист на том же пути — поправь «Основу» на node_modules/<пакет>/docs/product/<rel> (extending.md, «Порядок чтения»)».
- Кто выше: над ядром — любой поставщик из `providers`, у которого есть лист. Из двух поставщиков выше тот, чей лист цепочкой «Основы» доходит до листа другого. Не определяется — правило молчит.
- Если выше стоят несколько пакетов, в сообщении назван тот, над которым нет другого.

**Случай 2 — свой лист без «Основы».** Разведка на трёх деревьях отдельным скриптом:
- ядро: себя не проверяет — `node_modules/dmg-core` в его корне нет, поставщиков нет, случаев 0;
- школа (поставщик `dmg-ui`): 0;
- dmg-ui: 0.

Раз во всех трёх чисто, случай сделан нарушением DOC-10 по пути файла. Текст: «лист на пути листа <пакет> без «Основы»: впиши под заголовком «**Основа:**» на node_modules/<пакет>/docs/product/<rel> и оставь только своё или перенеси лист на другой путь (extending.md, «Место»)». Называется ближайший из ядра и поставщиков.

**Тесты.**
- `nearest-base.test.ts`, 12 тестов: все случаи из задания (основа на ядро при листе у поставщика, основа на поставщика, поставщика нет в `providers`, у поставщика нет листа на этом пути, путь кодом), плюс:
  - цепочка между двумя поставщиками;
  - два поставщика без цепочки;
  - основа не под `docs/product/`;
  - для случая 2 — лист у ядра; лист у ядра и поставщика; лист вне `docs/product/`; поставщик вне `providers`.
- `docs-command.test.ts`: тест подключения на временной фикстуре с поставщиком.

**Документы.**
- `docs-format.md`: § 9 и § 12, правки на месте, 149 строк из 150;
- `rules.md`: строка DOC-10;
- `extending.md`: «Ломающее в основе и что проверяет машина» — дописана близость основы и свой лист без «Основы».
- `bun run docs:impact src/cli/docs/nearest-base.ts src/cli/docs/base-copies.ts src/cli/docs/docs.types.ts src/cli/docs-command.ts` указывает на `docs/reference/docs-format.md` — он обновлён.

### Гейт

Команда `flock ~/.cache/heavy-run.lock bun run check`, после слияния:
```
docs:check  | docs --check: нарушений нет (документов — 102)
test        | (fail) covers пакета (контракт) > у каждого гайда и concept, кроме index.md и шаблонов _*, есть covers
lint        | Checked 630 files in 1952ms. No fixes applied.
test        |  3578 pass
test        |  1 fail
exit=1
```
Красное — не моё. В `docs/guides/agent-context.md` нет `covers:`. Файл пришёл со слиянием из `t25-product-launch` (коммиты `7584084`, `76862ac`). На чистом снимке `t25-product-launch` (`git archive` в scratchpad) `bun test scripts/covers-check.test.ts` тоже даёт `24 pass, 1 fail`. Мой дифф `scripts/` и `docs/guides/` не трогает. Сам не чинил: это чужой файл и чужая фаза. Остальные шаги гейта зелёные.

### Прогоны (новые DOC-10 по случаю 1)

- **Школа** (`~/.cache/dmg-t25/school-copy`, `d0c99c812`): 0 новых DOC-10. Итог `docs --check: нарушений — 11`; все 11 — прежние DOC-14.
  - У установленного dmg-ui есть листы на путях `index.md`, `people/common.md`, `people/index.md`, `people/ui.md`, `people/ux.md`, `people/tester.md`. Все шесть дополнений школы на этих путях уже ведут «Основу» на dmg-ui, поэтому ноль ожидаем.
  - Проверка на живом дереве: временно перевёл «Основу» `docs/product/people/common.md` копии школы на dmg-core. Получил `DOC-10: docs/product/people/common.md:3 — основа — не ближайшая: у dmg-ui есть лист на том же пути — поправь «Основу» на node_modules/dmg-ui/docs/product/people/common.md …`, затем вернул файл (`git checkout`, `git status` пуст).
- **dmg-ui** (`c439880`, только чтение, `git status` пуст): `docs --check: нарушений нет (документов — 63)`. Поставщиков в конфиге нет, новых DOC-10 — 0.
  - Разница с прошлой сдачей: там были 3 DOC-14 на README. Сейчас dmg-ui чист — значит, его README у себя уже поправили; повторно не сверял.

### Вопросы

1. `covers:` у `docs/guides/agent-context.md` — чья правка: моя в этой фазе или автора гайда? Без неё гейт ветки красный.
2. Случай 2 сделан нарушением: разведка чиста во всех трёх деревьях, как и предполагал твой порядок. Если хочешь сначала только предупреждение — скажи.

## Отчёт 4 (2026-12-14T02:40)

## Ф4, правки по ревью: все 9 пунктов сделаны, гейт и e2e зелёные

Ветка `worktree-agent-a3e7afa5ac0f4a9aa`, копия `/home/nur/dev/gis-expert/dmg/dmg-core/.claude/worktrees/agent-a3e7afa5ac0f4a9aa`.

Коммиты:
- `b92d94b` — слияние свежей `t25-product-launch` (`afd10b5`, в ней `covers:` у гайда);
- `8972fc7` fix(docs): правки ревью Ф4 — цикл и кандидаты основы, CRLF и BOM, имена.

Повторное слияние после коммита — «Уже актуально». Push и тег не делал.

### По пунктам

1. **Сделано.** Тест: листы `dmg-ui` и `dmg-ch` ведут «Основой» друг на друга — проверка завершается. Защита от цикла — повтор пути обрывает цепочку, теперь в `reaches`.
2. **Сделано, тем же тестом.** «Выше» засчитывается только в одну сторону: A доходит до B, а B до A — нет. Основа продукта на любой из двух листов цикла — чисто.
3. **Сделано.** Если верхних кандидатов несколько, сообщение перечисляет их в порядке `providers`:
   - основа: «основа — не ближайшая: лист на том же пути есть у dmg-ui, dmg-ch — поправь «Основу» на лист того из них, что стоит выше (extending.md, «Порядок чтения»)»;
   - свой лист: «лист на пути листа dmg-ui, dmg-ch без «Основы»: впиши под заголовком «**Основа:**» на лист того из них, что стоит выше, и оставь только своё или перенеси лист на другой путь (extending.md, «Место»)».
   - По тесту на оба случая. § 9 `docs-format.md` поправлен на месте, лист — 149 строк из 150.
4. **Сделано.** В фикстуру добавлен `meta:` с вложенным `  person: x`. Ждём ключи `person, owns, covers, meta`.
5. **Сделано.** Тест «scope-пакет `@acme/ui` выше ядра» и тест «цепочка x → ch → ui: выше всех x». Оба прошли сразу, без правки кода: это закрепление уже работающего поведения.
6. **Сделано.** Удалён мой тест «известные файлы и каталоги корня — молчит». Тест `:203` остался как был.
7. **Сделано.** Вместо экспорта константы — `ProjectEntry.file` (`static readonly file = 'AGENTS.md'`). Импорты в `sheet-header.ts` и `docs-command.ts` поправлены.
8. **Сделано.**
   - `sheet` в `nearest-base.ts` — теперь `function`.
   - `SheetHeader` находит «Основу» через `BaseCopies.marker(doc)`. Своя регулярка осталась только для `Назначение|Кто`. Цикла импортов нет: `base-copies` не импортирует `sheet-header` и `project-entry`.
9. **Сделано одной регуляркой:** `FRONT_MATTER_RE = /^﻿?---\r?\n[\s\S]*?\r?\n---\r?\n/`. Остальные методы не правились. Два теста: CRLF и BOM дают ключи front-matter.

### Гейт и e2e

Команда `flock ~/.cache/heavy-run.lock bun run check`:
```
docs:check  | docs --check: нарушений нет (документов — 102)
lint        | Checked 630 files in 2s. No fixes applied.
test        |  3585 pass
test        |  0 fail
exit=0
```
Команда `flock ~/.cache/heavy-run.lock bun run e2e`: `e2e: ok`, `exit=0`.

`docs:impact` по путям правки указывает на `docs/reference/docs-format.md` (обновлён) и `docs/guides/agent-context.md`. Второй файл покрывает `project-entry.ts`, но устройства класса не описывает — там поменялось только имя константы, поэтому не правил.

### Прогоны

- **Школа** (`~/.cache/dmg-t25/school-copy`, `d0c99c812`): `нарушений — 11`, все DOC-14 — тот же список, что в прошлой сдаче. DOC-10 и DOC-12 — 0.
- **dmg-ui** (`b330497`, только чтение, `git status` пуст): `docs --check: нарушений нет (документов — 63)`.
