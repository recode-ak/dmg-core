# Предел теста 30 с в новом проекте

Малая работа, баг-фикс. Ветка `work/2026-12-24-scaffold-timeout`. Запись DISC-115. Слово Нурболата, 2026-12-24: «ок, закрой мелкие, как сделаешь выкати».

## Рамка

- **Боль.** У нового проекта `bun test` снимает тест по пределу 5 с: под загрузкой машины гейт краснеет без причины в коде. У самого пакета и у `mutate` предел уже 30 с.
- **Кому хуже.** Зависший тест виден на 25 с позже.
- **Граница.** Готовые проекты сами не меняются: строка журнала выпусков говорит, что вписать.

## Бриф

1. **Контракт.** Каждый скрипт `test`, который пишет каркас (`src/cli/scaffold/project-files.ts` и корень, и пакеты монорепо — `bun test --pass-with-no-tests`, найти поиском), получает `--timeout 30000`. Число — одна константа каркаса; у `main.test.ts` каркаса свой предел 30 с (D-161) — стал лишним, снять, если ничего другого не держит.
2. **Случаи до кода.** Ожидания `project-scaffold.test.ts` и `project-scaffold.monorepo.test.ts`. Проект, где скрипт `test` уже свой (`project-manifest`), — не переписывается: есть тест — новый не нужен.
3. **Документы.** Где предел или скрипт `test` каркаса назван (`docs/`, `llms.txt`, README) — поиском. DISC-115 снять. Строка в `CHANGELOG.md`, «Готовится»: новым проектам — само, готовым — `--timeout 30000` в свой скрипт `test` по желанию.

## Задачи

- [x] тест красный, код, документы
- [x] сдача, гейт, e2e, мутации
- [x] ревью
- [x] итог

## Журнал

- 2026-12-24: заведена.
- 2026-12-24: код в `afb9f40`, гейт и e2e зелёные; ждёт ревью.
- 2026-12-24: реализация обеих малых работ — одна комната, Sonnet medium, 169 тыс. токенов, 8 мин.
- 2026-12-24: ревью обеих — Opus medium, 97 тыс. токенов, 1,5 мин: важных нет, мелкие взяты: `init` поверх своего `"test": "bun test"` о пределе не говорит — сказано в журнале выпусков, строки вывода не добавляли.

## Итог

Сделано по рамке; отступления — в сдаче. Решено без человека: одно ревью на две работы. Хвостов нет.

## Сдача

Статус — готово. Коммит `afb9f40` (база `8305f67`).

- **Сделано:** `GenLayout.testTimeoutFlag` (`--timeout 30000`) — в скрипте `test` корня каркаса и в `defaultPackageScripts`.
- **Красный:** 7 ожиданий скрипта `test` (каркас single и monorepo, `layout.test.ts`, `module-package.test.ts`) — 88 pass, 7 fail; затем тест своего `bun test` — 18 pass, 1 fail с конфликтом `scripts.test`.
- **Проверки:** `bun run check` — код 0, 5003 pass, 0 fail; `bun run e2e` — код 0, `e2e: ok`.
- **Места правки:** поиск `git grep -n "pass-with-no-tests" -- src docs`. Найдено и обновлено: `src/gen/layout.ts:75`, `src/gen/layout.test.ts:385`, `src/gen/kinds/module-package.test.ts:46`, `src/cli/scaffold/project-scaffold.monorepo.test.ts:183,202,216,240`, `docs/reference/gen.md:50`, `docs/guides/provider-extension.md:103`.
- **Документы:** `docs/guides/project.md` — обновлён; `docs/guides/provider-extension.md` — обновлён; `docs/reference/gen.md` — обновлён; `CHANGELOG.md` — строка; DISC-115 снята из `docs/roadmap/discussion.md`.
- `docs/concepts/reading-a-module.md` — не затронут, потому что под его `covers:` изменён только тест `src/gen/kinds/module-package.test.ts`, скрипта `test` лист не называет.
- `docs/guides/layer-code.md` — не затронут, потому что под его `covers:` изменён только тест `src/gen/kinds/module-package.test.ts`, скрипта `test` лист не называет.
- `docs/reference/naming.md` — не затронут, потому что под его `covers:` изменён только тест `src/gen/kinds/module-package.test.ts`, скрипта `test` лист не называет.
- **Мутации:** [mutations.md](./mutations.md) — 9, убито 8, выжил 1: `project-manifest.ts:178`, снят операнд `ACCEPTED[path] !== undefined` — эквивалентен (значения из JSON не бывают `undefined`).

**Отступления:**

- Пакеты от `gen module` и слоёв поставщиков тоже получают флаг: константа скриптов у них с каркасом одна (`src/gen/layout.ts`).
- Свой `"test": "bun test"` в проекте `init` оставляет как есть, без конфликта (`project-manifest.ts`, тест там же): иначе новое значение каркаса отказывало бы проекту, который раньше проходил.
- Предел 30 с в `main.test.ts` каркаса оставлен: прямой `bun test` (без `run`) скрипт не читает.
- `project-scaffold.e2e.test.ts` зовёт `bun run test` вместо `bun test` — прежний вызов скрипт каркаса не проверял и оставался с 5 с.

**Пробелы:** нет

