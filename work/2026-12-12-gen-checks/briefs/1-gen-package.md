# Бриф Ф1. `gen`: пакет единицы

## 1. Цель и режим
Пакет единицы, созданный `gen`, встаёт в проект как соседние: зависимости по алфавиту, скрипты гейта пакета из конфига (одна форма для своих видов и поставщиков), спецификатор `dmg-core` и `valibot` — как у проекта. Режим: баг-фикс (порядок) + новое поведение. Служебно — `json-file.test.ts` под нагрузкой.

## 2. Границы
Трогаем: `src/gen/package-manifest.ts`, `src/gen/kinds/module-package.ts`, `src/gen/layout.ts`, `src/gen/project-config.ts`, `src/cli/package-source.ts`, `src/cli/dmg-core-cli.ts`, `src/app/storage/json-file.test.ts`. Не трогаем: виды `dmg-ui` (DISC-UI-53, трек 5), `init` (`ProjectManifest` уже сохраняет объявленное проектом), `applyPlan` и перенос строк (DISC-1, остаток).

## 3. Было → станет
- `withDependency` — ключ в конец → по алфавиту среди `dependencies` (сравнение строк, как `bun add`: `@acme/…` раньше `dmg-core`).
- `planModulePackage` — `dependencies: { dmg-core, valibot, <домен> }` → по алфавиту; `scripts: { test: PACKAGE_TEST }` → `layout.packageScripts(m)`.
- Конфиг: новый ключ `gen.packageScripts` — объект, значения — непустые строки; `{m}` в значении → имя модуля. Неверная форма — `ProjectConfigError` «gen.packageScripts — …».
- `PackageSource.moduleDependencies()` — `^<версия>` → `moduleDependencies(project?)`: спецификатор из `dependencies`/`devDependencies` манифеста проекта (dependencies главнее), иначе прежнее. `DmgCoreCli.gen` читает `package.json` корня проекта (нет файла или битый JSON — как нет объявления: `gen` не отказывает из-за чужого файла).

## 4. Что уже есть
`ProjectConfig.genSettings` — образец разбора ключа с отказом по полю (`appDef`, `package`); `GenLayout.fill` — подстановка `{m}`; `PACKAGE_TEST` — умолчание, остаётся экспортом (у `dmg-ui` копия до DISC-UI-53).

## 5. Контракты
- `GenLayoutSettings.packageScripts?: Readonly<Record<string, string>>`.
- `GenLayout.packageScripts(module: string): Record<string, string>` — с `{m}`; без ключа — `{ test: PACKAGE_TEST }`. Поставщик зовёт через `context.layout`.
- `PackageSource.moduleDependencies(project?: { dependencies?, devDependencies? }): Record<string, string>`.
- Константа умолчания — в `layout.ts` (`GenLayout.defaultPackageScripts`), `module-package.ts` её реэкспортирует как `PACKAGE_TEST` для совместимости.

## 7. Случаи
1. `withDependency` вставляет по алфавиту в середину и в начало; прочие поля и порядок ключей манифеста целы (unit, `package-manifest.test.ts`).
2. `planModulePackage`: `dependencies` по алфавиту (`@acme/domain` первым) — текст файла (unit).
3. `gen.packageScripts` задан → `scripts` ровно он, `{m}` подставлен; не задан → `{ test }` (unit, `module-package.test.ts` и `layout.test.ts`).
4. Конфиг: не объект, пустое значение, не строка — отказ с полем (unit, `project-config.test.ts`).
5. `moduleDependencies`: проект объявил `dmg-core` git-спецификатором → он; в `devDependencies` → он; не объявил → `^версия`; `valibot` — тем же правилом (unit, `package-source.test.ts`).
6. Сквозной: `DmgCoreCli.gen` во временном проекте с `package.json` (`dmg-core: github:…#v0.20.1`) и `gen.package` → пакет модуля с тем же спецификатором (`dmg-core-cli.test.ts`).
7. `json-file.test.ts`: тест гонки — свой таймаут, меньше записей; проверка — прогон под нагрузкой (параллельно с `bun test` всего репо) зелёный.

Не проверяем повторно: разбор прочих ключей `gen`, обход маркеров.

## 8. Критерии приёмки фазы
Критерии spec 1–4, 14; `bun test src/gen src/cli src/app/storage` зелёный; гейт фазы — `flock … bun run check`. Правила: CODE-02, TST-09 (тест не читает Def как данные), DOC-04.

## 9. Документы
`docs/reference/gen.md` — ключ `packageScripts` в таблице `gen`, пример, абзац «Слои поставщиков» (`layout.packageScripts`), спецификатор зависимостей пакета модуля; `docs/guides/provider-extension.md` — если описывает пакет слоя; `docs:impact` по путям правки. Очередь: DISC-1 — пункт `PACKAGE_TEST` снят (форма — `gen.packageScripts`), DISC-39 — (а) снят.

## 12. Комнаты
Менеджер в комнате брифа: test-designer → developer, ритм «по одному». Ревью — отдельная комната на коммите фазы.

## 13. Риски, решено без человека
- Риск: проект с `gen.packageScripts` без `test` — пакет без тестов; это выбор проекта.
- Решено: см. spec § 6 (имя ключа, `{m}`, корневой манифест).

## 14. Сдача
- **Статус:** готово. Кр. 1–4, 14.
- **Сделано:** `PackageManifest.withDependency` и новый `PackageManifest.sorted` — по алфавиту; `planModulePackage` — `dependencies` по алфавиту, `scripts` — `layout.packageScripts(m)`; `gen.packageScripts` (`ProjectConfig`, отказ по полю); `GenLayout.packageScripts`, `GenLayout.defaultPackageScripts`; `PACKAGE_TEST` — реэкспорт умолчания; `PackageSource.moduleDependencies(project)`, тип `ProjectManifest`; `DmgCoreCli.gen` читает `package.json` корня (нет/битый — пусто). Образец поставщика `src/testing/example-provider/dmg-core.ts` пишет `scripts` из `layout.packageScripts` — пример для `dmg-ui`.
- **Отступления от брифа:** образец поставщика — сверх брифа (иначе API поставщика не показан и не проверен сквозным тестом). `json-file.test.ts` — не «меньше записей», а окно времени 2 с или до первой ошибки читателя, срок теста 15 с: прежний счёт 20 записей мутант (запись без `rename`) переживал 3 из 3, при 40 — убит 1 из 3; окно — убит 2 из 5. Ловля гонки вероятностная, как и была.
- **Проверки:** `bun test src/cli src/gen src/testing` — 1210 pass; `json-file.test.ts` — 9 pass, 2 с; мутант гонки — ручной прогон (выше).
- **Крайние случаи:** вставка в начало и середину; `devDependencies` проекта; `dependencies` главнее `devDependencies` для каждого пакета отдельно; битый `package.json` проекта; пустая команда скрипта. Лишних тестов нет: прежний тест `withDependency` «поля сохраняются» (`toEqual`, порядок не видит) оставлен — держит сохранность полей.
- **Удалённых тестов нет.**
- **Сомнения:** `moduleDependencies` берёт спецификатор только из корневого `package.json`; в монорепо, где `dmg-core` объявлен лишь в пакетах workspaces, останется `^<версия>` → альтернатива — искать в пакете сборки; цена — ещё одно чтение и правило выбора.
- **Хвосты:** ловля неатомарной записи `JsonFile` вероятностная (≈1/3 за прогон) — кандидат: детерминированная проверка `rename` (временный файл видим до записи).
