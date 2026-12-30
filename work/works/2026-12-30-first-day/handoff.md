# Сдача фазы кода

Ветка `first-day`, база — `282bf97d`. Коммиты: DISC-158 `f8a5bbe8`, п. 2 `6c0afe2b`, п. 6 `c12e073a`, отказ «слоя нет» `9d53e6cb`, заготовки `gen uc` `49d87a50`, перенос `join` `6cd39b57`, `verified` `d926d30f`.

## Сдача

### Документы `docs:impact`

- `docs/concepts/errors.md` — не затронут, потому что сбой назван кодом `SERVER_INTERNAL`, подписи нет.
- `docs/concepts/layers.md` — не затронут, потому что меняется только текст сообщения MAN-03.
- `docs/concepts/manifests.md` — не затронут, потому что правила проверки Def и `rejects` прежние.
- `docs/concepts/reading-a-module.md` — не затронут, потому что пример и порядок чтения модуля прежние.
- `docs/guides/aggregate.md` — обновлён.
- `docs/guides/app.md` — не затронут, потому что в `app-wiring.ts` изменён только перенос строки `join(…)`.
- `docs/guides/errors.md` — обновлён.
- `docs/guides/graph-extension.md` — не затронут, потому что изменён только тест текстов ошибок.
- `docs/guides/layer-code.md` — не затронут, потому что пара «контракт и реализация» и зоны прежние.
- `docs/guides/layer-review.md` — не затронут, потому что чек-лист не называет ни заготовок, ни подписей.
- `docs/guides/provider-extension.md` — обновлён.
- `docs/guides/use-case.md` — обновлён.
- `docs/reference/gen.md` — обновлён.
- `docs/reference/naming.md` — не затронут, потому что имена и раскладка файлов прежние.

Вне перечня обновлены: `docs/reference/errors-result.md`, `docs/reference/rules.md`, `docs/reference/manifests.md`, `docs/guides/repo.md`, `docs/guides/state.md`, `docs/guides/project.md`, `docs/decisions.md` (D-189), `docs/roadmap/discussion.md` (сняты DISC-157 и DISC-158; заведены DISC-159, DISC-160, DISC-161), `CHANGELOG.md`.

### Поиск по понятиям

- `git grep -n "Внутренняя ошибка" -- docs src llms.txt README.md` — только журнал решений, история: docs/decisions.md:961,2165,2179,2188.
- `git grep -n "Произошёл сбой" -- docs llms.txt README.md` — новая подпись: docs/guides/repo.md:62, docs/reference/errors-result.md:42, docs/roadmap/discussion.md:392,507,510.
- `git grep -n -F "v.trim" -- docs llms.txt README.md` — новые строки: docs/guides/state.md:48, docs/reference/manifests.md:55.
- `git grep -n -F -e "--as" -- docs llms.txt README.md` — новые строки: docs/decisions.md:2300,2302, docs/guides/project.md:101, docs/guides/provider-extension.md:88, docs/guides/use-case.md:28, docs/reference/gen.md:22,29.
- `git grep -n -F "Слоя нет" -- docs llms.txt README.md` — новая строка docs/guides/provider-extension.md:90; docs/product/processes/committee.md:60 — о другом.
- `git grep -n -F "rejects" -- docs/guides docs/reference docs/concepts` — фраза «без `payload`» добавлена у примера в aggregate.md, в MAN-12 и errors.md; все места прочитаны: docs/guides/aggregate.md:22,29,30,42,47,61,64,74,83, docs/guides/errors.md:16,37, docs/reference/rules.md:137,191, docs/concepts/manifests.md:37, docs/reference/manifests.md:20,42, docs/reference/testing.md:45,109.
- `git grep -n -F "gen uc" -- docs/guides docs/reference docs/concepts README.md` — прочитаны: README.md:61,83, docs/guides/aggregate.md:22, docs/guides/facade.md:29, docs/guides/layer-code.md:63, docs/guides/module.md:28, docs/guides/project.md:56,91,92,101,155, docs/guides/provider-extension.md:88, docs/guides/use-case.md:28,35, docs/reference/gen.md:28,29,34.
- `git grep -n -E "DISC-15[78]" -- docs src` — мест нет.

### Проверки

- `bun run e2e` на `d926d30f` — зелёный, код 0.
