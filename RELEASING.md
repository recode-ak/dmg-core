# Поставка и публикация `dmg-core`

Реестр разработки пакета (в tarball не входит). Репо — приватный GitHub `<owner>/dmg-core`; поставка — git по тегу (первый — `v0.1.1`, 2026-11-14), потребители подключают `#vX.Y.Z`. Поставка других пакетов DMG (`dmg-ui` и следующих) — та же.

## Способы поставки

| Способ | Спецификатор у потребителя | Плюсы | Минусы |
|---|---|---|---|
| **git по тегу** (приватный GitHub) | `git+ssh://git@github.com/<owner>/dmg-core.git#v0.1.0` | одна строка — локально, на сервере, в новом проекте; версия — тег, коммит фиксирует `bun.lock`; без scope и токенов в `bunfig.toml` | на каждой машине — ssh-доступ (deploy key на сервере); semver-диапазонов нет — обновление правкой тега; Bun ставит из git всё дерево тега, `files` не применяется — тег ставится на коммит выпуска с деревом `bun pm pack` (D-132) |
| npm (публичный) | `"dmg-core": "^0.1.0"` | стандартно, semver, `files` и `bin` проверены `bun run e2e` (`npm publish --dry-run`) | код публичен; имя надо проверить (`npm view dmg-core` → 404 на 2026-10-26) |
| GitHub Packages | `"@<owner>/dmg-core": "^0.1.0"` | приватно, semver | обязателен scope → переименование импортов у потребителей; токен в `bunfig.toml` на каждой машине |
| свой registry (Verdaccio и т. п.) | `"dmg-core": "^0.1.0"` + `registry` в `bunfig.toml` | приватно, semver, без scope | сервис, который надо держать и бэкапить |
| tarball в репо потребителя | `file:./vendor/dmg-core-0.1.0.tgz` | без сети и ключей | двоичный файл в git на каждую версию, копия в каждом проекте |

**Рекомендация:** git по тегу (приватный GitHub) — сейчас, пока потребитель один-два проекта автора. npm — когда пакет станет нужен не только своим проектам (semver-диапазоны, публичная документация).

## Чек-лист релиза (git по тегу)

Пункты 2 и 6 — разовые, выполнены при первом релизе; нужны новому репо пакета DMG.

1. **Пакет готов:** работы выпуска прошли шаги «Знание оседает» и «Журнал выпусков» своего закрытия ([«Работа с выпуском»](docs/product/works.md#закрытие-работы)) — находки documentalist идут в коммит релиза, а не следующим выпуском; итог — до слияния, фасилитация и архив — после выпуска. `bun install && bun run check && bun run e2e` зелёные; `bun run docs:covers --strict` без предупреждений — документы с `covers:` не отстали от исходников (D-59); `version` в `package.json` равна будущему тегу; в `docs/decisions.md` и `docs/roadmap/debt.md` нет записей «до релиза». Ломающий выпуск — решение в `docs/decisions.md`: первая строка «Версия `X.Y.Z`.», разделы «Что сломано» и «Подъём» (D-130). **Журнал выпусков** (D-138): строки раздела «Готовится» файла `CHANGELOG.md` переносятся под новый заголовок `## [X.Y.Z] — ГГГГ-ММ-ДД` со строкой «**Ломает:** D-<n> — …» или «**Ломает:** ничего», «Готовится» остаётся пустым — иначе `release-tree --branch` выпуск не соберёт; текст раздела команда кладёт в сообщение коммита выпуска. Коммит релиза — `chore(release): vX.Y.Z — …`, без пересказа журнала. **Пакеты-потомки** (`dmg-ui` и следующие): их `peerDependencies` `dmg-core` принимает новую версию (`git grep '"dmg-core"' -- '*package.json'` в репо потомка); при `^0.x` новая минорная ядра с прежним диапазоном не ставится — выпуск потомка с поднятым диапазоном готовится вместе с ядром.
2. **Репо на GitHub:** приватный `dmg-core`; поле `repository` в `package.json`; `git remote add origin git@github.com:<owner>/dmg-core.git`; `git push -u origin main`.
3. **Тег — на коммит выпуска, не на коммит релиза main** (D-132). Коммит релиза main запушен (`git push origin <sha релиза>:main`); дальше:
   ```bash
   SHA="$(bunx dmg-core release-tree --branch release <sha релиза>)"   # в репо ядра: bun src/cli/main.ts release-tree …
   bunx dmg-core release-tree --verify "$SHA"                       # дерево = bun pm pack
   git tag vX.Y.Z "$SHA" && git push origin release vX.Y.Z
   ```
   Команда строит коммит из `git archive <sha релиза>` (рабочее дерево не важно), родители — прошлый выпуск (`release`, иначе `origin/release`) и `<sha релиза>`; без `--branch` ветка не двигается, печатается только sha. Тег `vX.Y.Z` без `release` не пушить: следующий выпуск ищет прошлый по ветке. Прежние теги (`v0.21.0` и раньше) не трогаем; потомок с ядром `v0.21.0` и старше берёт команду из репо ядра: `bun <репо ядра>/src/cli/main.ts release-tree …`. **После push тега:** номер версии — в заявках и запросах канала, которые выпуск закрывает ([«Возврат версией»](docs/product/platform/processes/request.md#возврат-версией)); работы выпуска уходят из «Ждёт выпуска» `work/index.md` в архив ([«Путь строки и архив»](docs/product/works.md#путь-строки-и-архив)).
4. **Проверка установки из git** (до замены у потребителя): пустой каталог → `bun add valibot @valibot/to-json-schema` → `bun add git+ssh://git@github.com/<owner>/dmg-core.git#vX.Y.Z` → `bunx dmg-core init --profile single` → `bun install` → `bun run docs:gen` → `bun run check` (порядок — подсказка в конце вывода `init`). Проверить: работает `bin` `dmg-core`, плагины biome по пути `node_modules/dmg-core/biome-plugins/`, у пакета нет своей копии `valibot`, в `node_modules/dmg-core/` нет `work/`, `AGENTS.md`, `scripts/`, `lint-fixtures/`, тестов вне `src/testing/example/` (`bun run e2e` проверяет это на коммите выпуска из `HEAD`). Пакет-потомок (`dmg-*`): то же — состав его `node_modules/<пакет>` после установки по тегу.
5. **Потребители:** в каждом проекте — во всех `package.json`, где объявлен `dmg-core`, прежний спецификатор → `git+ssh://…#vX.Y.Z` (`git grep -l '"dmg-core":'`); ломающий выпуск — шаги «Подъём» его решения; `bun install`; `bun run check`; у продукта — `bunx dmg-core launch --check`: ответ не хуже, чем до подъёма: выпуск мог добавить лист контура или пункт проверки; коммит.
6. **Прод-сервер:** ssh-ключ сервера — deploy key репо `dmg-core` (только чтение); если на сервере несколько ключей GitHub — `Host`-алиас в `~/.ssh/config` и он же в спецификаторе; `bun install --frozen-lockfile` в `deploy.sh` клонирует пакет сам.
7. **CI** (по желанию, позже): `bun install` → `bun run check` → `bun run e2e` на push и теги.

## Обновление пакета у потребителя

1. Правка в репо пакета → `bun run check && bun run e2e` → коммит.
2. До релиза (`file:`): в проекте `bun install` (новые файлы подтягиваются только так) → `bun run check`.
3. После релиза: `version` в `package.json` → коммит выпуска и тег `vX.Y.Z` (шаг 3 чек-листа) → push `release` и тега → в проекте замена `#vX.Y.Z` во всех `package.json` → ломающий выпуск — шаги «Подъём» его решения → `bun install` → `bun run check`.

## Переход на npm (когда понадобится)

1. `npm view dmg-core` → 404, иначе scope `@<owner>/dmg-core` и замена импортов у потребителей.
2. `bun run e2e` (в нём `npm publish --dry-run` и состав tarball) → `npm publish` по тегу (токен — в секретах CI).
3. У потребителей `git+ssh…#vX.Y.Z` → `"^X.Y.Z"`.

## Другие пакеты `dmg-*`

Тот же способ (D-132): после коммита релиза на main — `bunx dmg-core release-tree --branch release <sha релиза>` (команда ядра из зависимости пакета), `--verify`, тег на sha, `git push origin release vX.Y.Z`. Состав дерева задаёт `files` пакета — тест состава архива `bun pm pack` (`dmg-ui`: `checks/package-files.test.ts`) держит его.
