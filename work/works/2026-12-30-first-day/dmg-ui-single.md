# Лист подключения `dmg-ui` для профиля `single`

Задание для `dmg-ui`, после правки номера версии (одна пишущая комната на репо). Источник — ответ web-команды 2026-12-30; шаги она прошла на `dmg-core` `v0.35.0` и `dmg-ui` `v0.66.0`: `arch:check`, `docs:gen:check`, `tslint`, `lint`, `docs:check`, `test` — код 0, `check` одной командой не гоняла.

**Образец:** `docs/guides/web-modules.md` ветки web-app (`~/dev/worktrees/dmg-ui/web-app`, только читать).

**Верно для `main`:** строки 17–24 (установка и `init`); «Следующие четыре вещи — одним шагом» (слои, `src/platform/ui/index.ts` с `// gen:exports`, набор с `modules: []`, `scripts/library.graph.ts`); `gen ui-module`, `gen story`, `gen screen`; «модуль сразу допиши в `modules`, иначе `ARC-13`»; `UI-13` на незаполненных `TODO`, `UI-04` на лишнем выходе `done`.

**Заменить:**
- `channels: [{ name: 'web-app', views: 'optional' }]` → `channels: [{ name: 'web' }]`;
- слои `fe-web-app` и `web-app-kit` → `fe-web` (`src/frontend/{m}/web`) и `web-kit` (`src/frontend/web-kit`).

**Не брать:** абзац о `views: 'optional'` (D-UI-258); ссылки на `web-modules-*.md`; «„Закрыть“ уже рисует каркас»; всё с раздела «2. Установка»; пункт «Чтения» — его меняет п. 5.

**Добавить:** после `gen screen` `docs gen` печатает «путь к коду найден не у всех узлов» — это заметка (нет `*.view.ts`), `docs:gen:check` остаётся зелёным.

**Место:** новый лист в `docs/guides/`, имя — не `web-modules.md` (конфликт при слиянии), строка в `llms.txt` и в оглавлении гайдов. Имя листа — сообщить dmgweb: при слиянии она сведёт свой лист к ссылке.

**Приёмка:** шаги листа, пройденные буквально в пустом каталоге, дают `bun run check` — код 0, и до, и после первого экрана. Затем — свежий читатель.
