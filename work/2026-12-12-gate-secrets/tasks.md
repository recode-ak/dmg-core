# Задачи: «Гейт и секреты» (трек 8)

Spec — [spec.md](./spec.md); журнал — [journal.md](./journal.md). Ведёт исполнитель трека под Автопилотом; координатор — сессия «Координатор платформы dmg» (push, тег, выпуск — координатор).

## План

Две фазы, комната — эта сессия (малые фазы по образцу), ревью — субагент, не автор.

| Фаза | Что | Гейт |
|---|---|---|
| Ф1 код | DEBT-10 (`SensitiveMask` — хвост `pipe`), DEBT-6 (грамматика префикса в `DebtRegistry`, отказ `DebtChecker`), e2e — состав по списку pack | `bun run check`, `bun run e2e` |
| Ф2 документы и реестр | R-29 (`facilitation.md`), DISC-12 (`docs-format.md`), уборка реестра, `docs:impact` по путям Ф1 | `bun run check` |
| Выпуск | `0.21.2`, коммит релиза | `check`, `e2e`, `docs:covers --strict` |

## Ф1 код

- [x] DEBT-10: тесты хвоста `pipe` (маска, `FieldDiff`) красные → `SensitiveMask.mask`
- [x] DEBT-6: тесты отказа `DEBT-UI` → грамматика в `DebtRegistry`, `DebtChecker`, `DeviationRegistry`
- [x] e2e: состав из git = список tarball
- [ ] гейт фазы, коммит `945a3e4`; ревью субагентом

## Ф2 документы и реестр

- [x] R-29: `facilitation.md` «Что делать с причиной»; шапка `work/observations.md`
- [x] DISC-12: `docs-format.md` § 7
- [x] реестр: DISC-15, DISC-6, DISC-29 → DEBT-4, DEBT-7, снять DEBT-10, DEBT-6
- [x] `docs:impact` по путям Ф1: `oplog.md` (маска `pipe`) — в коммите Ф1; `layers.md`, `manifests.md`, `layer-review.md`, `state.md` — не затронуты (о префиксе и хвосте `pipe` в них ничего)
- [ ] гейт, коммит; ревью работы вместе с Ф1

## Выпуск

- [ ] `version` 0.21.2, гейт и e2e, коммит релиза; доклад координатору (sha)
- [ ] после выпуска (координатор): итог, фасилитация, архив
