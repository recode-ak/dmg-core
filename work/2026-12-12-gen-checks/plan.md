# План: «gen и проверки»

Spec — [spec.md](./spec.md). Шляпы — с подменой команды платформы: tech-lead пакета, platform-architect (правка платформы — триггер architect), keeper вместо product. data-keeper — не сработал (форматы записей не меняются; `call` защищает живой каталог, но в работе по нему не запускается); security-auditor — сработал на Ф5 (новый вход: вызов UC от выбранного `Caller`) — взгляд в брифе Ф5.

## 0. Саммари

Шесть фаз кода, каждая — тесты раньше кода, гейт фазы, ревью в отдельной комнате; затем выпуск `0.21.0`.

| Ф | Цель | Критерии spec |
|---|---|---|
| 1 | `gen`: пакет единицы — зависимости по алфавиту, `gen.packageScripts`, спецификатор из проекта; стабильный `json-file.test.ts` | 1–4, 14 |
| 2 | `gen er --calls` | 5 |
| 3 | `docs --check`: копия основы, сироты, пути `node_modules/dmg-*` | 6–8 |
| 4 | DOM-19 плагином | 9 |
| 5 | `dmg-core call` и гайд | 10–12 |
| 6 | образец Job с `this.call` | 13 |
| 7 | выпуск: D-131, знание, версия | 15–16 |

Форма `gen` стабильна после Ф2 — сигнал координатору о близости `0.21.0` (стыковка с `dmg-ui`); API `call` — после Ф5.

## 1. Расхождения

- R-16 называет `gen package` (DISC-39 (а)): такого вида нет — зависимость пишет `gen module` с `gen.package` (`PackageSource.moduleDependencies`, `src/cli/package-source.ts`). Критерий 4 — про него.
- R-19: «каталог из окружения» — у u7 переменная `DB_DIR`, у раннера каркаса — `APP_DATA_DIR`; берём `APP_DATA_DIR` (spec § 6).

## 2. Что уже есть

- `PackageManifest.withDependency` (`src/gen/package-manifest.ts`) — место бага порядка; `planModulePackage` (`src/gen/kinds/module-package.ts`) — `PACKAGE_TEST`, `EXTERNAL`.
- `ProjectConfig.genSettings` (`src/gen/project-config.ts`) — разбор ключей `gen` с отказом по полю; `GenLayout` — один источник раскладки для своих видов и поставщиков (`GenContext.layout`).
- `ReactionTemplate` (`src/gen/kinds/operation.ts`), `GenFlags` — флаги без значений; `kindNames` — имя Def по имени UC.
- `DocsTree`, `DocLinks`, `DocsChecker` (`src/cli/docs/`) — обход от входов, части отчёта `DocReportPart`; `MarkdownDoc` — строки, ссылки, блоки кода.
- Плагины `biome-plugins/*.grit` и `LintMap` каркаса (`src/cli/scaffold/lint-map.ts`), фикстуры `lint-fixtures/`.
- `ApiApp.dispatchByName` (D-54), `CallerResolver` и `RunnerCli` каркаса (`src/cli/scaffold/app-sources.ts`) — образец разбора `call`; `AppLoader` (`src/cli/app-loader.ts`) — загрузка файла проекта по признакам, не `instanceof`.
- Образец Job — `ArchiveDoneTasksJob` учебного `todo`; вызов чужого UC — `AssignTaskUc` (`GetUserUcDef`).

## 3. Устройство

- **`gen`**: `GenLayoutSettings.packageScripts?: Record<string, string>`; `GenLayout.packageScripts(module)` — скрипты с подставленным `{m}` или умолчание. `PackageSource.moduleDependencies(projectManifest?)` — спецификатор из проекта поверх `^<версия>`; читает `DmgCoreCli.gen` (корень проекта). `GenArgs.calls?: { module, uc }` — значение флага `--calls`; `GenFlags` получает опции со значением.
- **`docs --check`**: части отчёта — `BaseCopies` (DOC-10), `PackagePaths` (DOC-04, пути кодом); сироты — список предупреждений в `DocsResult` (`warnings`), печать без смены кода выхода.
- **DOM-19**: `biome-plugins/dom-19-ar-static-factories.grit`, строка `LintMap` на `${domain}/**/*.ar.ts`.
- **`call`**: секция конфига `call: { app, live? }` (`ProjectConfig`), команда `CallCommand` (`src/cli/call-command.ts`) — разбор аргументов, проверка каталога, загрузка фабрики, `dispatchByName`; ветка `main.ts`.

## 4. Фазы

Комната и ритм — у всех фаз: менеджер в комнате брифа (test-designer → developer), ритм «по одному»; модель — основная сессия. Ревью — отдельная комната (субагент) на снимке коммита фазы.

### Ф1. `gen`: пакет единицы
- **Цель:** пакет единицы встаёт в проект без ручной правки (US: tech-lead продукта, `dmg-ui`).
- **Трогает:** `src/gen/` (manifest, module-package, layout, project-config), `src/cli/package-source.ts`, `dmg-core-cli.ts`; `json-file.test.ts`.
- **Режим:** баг-фикс (порядок) + новое поведение.
- **Приёмка:** тесты критериев 1–4; `bun test src/gen src/cli` зелёный; `json-file.test.ts` — таймаут теста и число записей под нагрузку; документы: `reference/gen.md`, `reference/project-config.md` (или где описана секция `gen`), DISC-1, DISC-39.

### Ф2. `gen er --calls`
- **Цель:** ER с вызовом чужого UC из заготовки. **Зависит:** Ф1 (те же файлы `gen`).
- **Приёмка:** тесты критерия 5 (план файлов, отказ флага у других видов), e2e-проверка компиляции заготовки в `src/gen/e2e.test.ts`, если образец там есть; `reference/gen.md`.

### Ф3. `docs --check`
- **Приёмка:** тесты критериев 6–8 на деревьях-фикстурах; `docs --check` пакета зелёный (своё — без новых нарушений); DISC-30 снят; `rules.md` DOC-10 — «test + review», `docs-format.md` § 12.

### Ф4. DOM-19 плагином
- **Приёмка:** фикстура с нарушением и без (`lint-fixtures`), тест карты линтера; `rules.md` DOM-19 — `lint + review`; эталон пакета чист.

### Ф5. `dmg-core call`
- **Приёмка:** тесты критериев 10–11 (временный проект с фабрикой), гайд (критерий 12); `main.ts` USAGE; взгляд security-auditor в брифе.

### Ф6. Образец Job с `this.call`
- **Приёмка:** Job в `todo` или новый, зовёт UC `users` через `calls`; тест; `job.md` — ссылка; снимок/граф эталона обновлён, если он его держит.

### Ф7. Выпуск
- D-131 (D-130), сужение DISC-1, DISC-39, снятие DISC-30; `docs:impact` по путям работы; полный гейт + `e2e` + `docs:covers --strict`; версия `0.21.0`, `summary.md`, коммит релиза. Доклад координатору; push и тег — координатор.

## 5. Доступ

Ф5 — новый вход «вызов UC от выбранного `Caller`»: `Caller` строит только резолвер приложения (`callers.resolve`), команда не создаёт `Caller` сама; доверенный канал — `cli` в `Trace`; живой каталог — отказ без `--live`. Подробно — бриф Ф5.

## 6. Вопросы человеку · Решено без человека · Вердикты

- Вопросов нет. Решено без человека — spec § 6; порядок фаз — Ф1 первой: на её форму опирается трек 5 `dmg-ui` → переиграть: нет.
- tech-lead, platform-architect, keeper (одна комната): план покрывает критерии 1–16; сверх рамки — ничего.
