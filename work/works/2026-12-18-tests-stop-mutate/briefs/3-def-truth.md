# Бриф Ф3: Def не врёт

Шляпы: tech-lead ядра (`domain`, `arch`, `app/use-case`), platform-architect («Совместимость»), test-designer. Триггеры data-keeper и security-auditor — нет.

## 1. Цель и режим

Отказ перехода для статуса, из которого переход идёт, и ошибка UC вне его `errors` больше не проходят молча. Режим — новое поведение (новые отказы проверки и рантайма).

## 2. Границы

- Код: `src/domain/aggregate/aggregate-def.types.ts` (`RejectsComplete`), `src/arch/def-checker.ts` (`checkRejects`), `src/app/use-case/use-case-from-def.ts` (`handle`); тесты рядом: `aggregate-def.test.ts`, `def-checker.test.ts`, `use-case-from-def.test.ts`.
- Поиск мест по признаку: `git grep -n "MAN-12\|ERR-02\|RejectsComplete\|вне .from\|не из ошибок агрегата" -- docs src ':!*.test.ts'` → `rules.md` MAN-12, ERR-02; `guides/aggregate.md` (образец `rejects`); `debt.md` DEBT-12; JSDoc `RejectsComplete`, `checkRejects`, `UseCaseRule`.
- Вне фазы: ER и Job (своих `errors` у прогона нет), фасад — тот же `handle`; «объявленная ошибка недостижима» — DISC-80.

## 3. Было → станет

| Было | Станет |
|---|---|
| `{ from: ['open'], to: 'done', rejects: { open: X, … } }` компилируется и проходит `DefChecker` | ошибка типа (`rejects.open?: never`) и MAN-12 «отказ X для статуса open, а из него — переход (from)» |
| MAN-12 повтора — отдельная проверка `repeatReject` (признак DEBT-12) | одна проверка: статус, из которого переход идёт (`from`, `to` повтора), с отказом — нарушение; текст повтора прежний |
| UC вернул ошибку вне `errors` и ядра — ответ как есть | вне `production`: `logger.error(<uc>, 'Ошибка <код> вне errors UC (ERR-02)')` и `SERVER_INTERNAL`; в `production`: `logger.warn` с тем же текстом, ответ как есть |

## 4. Что уже есть

- Приём режимов — `OperationFromDef.createUow` (`src/app/operation/operation-from-def.ts`): вне `production` нарушение Def — исключение, в `production` — `warn`; тесты-образцы — `use-case-from-def.test.ts` «незаявленное событие в test → SERVER_INTERNAL», «… в production — warn, операция проходит».
- MAN-12 повтора (D-135) — образец теста `def-checker.test.ts` «повтор (`idempotent`) с отказом для `to`»; тип — `aggregate-def.test.ts` (`@ts-expect-error`).
- `CoreErrors` (`src/kernel/errors/core-errors.ts`) — коды ядра; `def.errors` — `ErrorDef` с `code`.
- Проба (2026-12-18): у open-school, quickstart, dmg-ui, примеров ядра отказов из `from` — 0 (скрипт по `*.ar.ts`).
- Долг: DEBT-12 снимается фазой (запись удаляется; признак `const repeatReject =$` уходит).

## 5. Контракты

`RejectsComplete<A>`: к требованию отказов вне `from` (и вне `to` повтора) — `rejects: { readonly [X in F & string]?: never }`.

| Неверное объявление | Отказ |
|---|---|
| отказ для статуса из `from` | `tsc` + MAN-12 (обход типа) |
| отказ для `to` повтора | как прежде: `tsc` + MAN-12, текст прежний |
| отказ для статуса вне `from` | норма, как прежде |
| UC вернул ошибку ядра (`ACCESS_DENIED` …) не из `errors` | норма: ядро всегда разрешено |
| UC вернул чужую доменную ошибку обходом типа (`as`) | вне `production` — `SERVER_INTERNAL` + `error`; в `production` — `warn` |

## 6. Случаи

Ритм — по одному.

1. Тип: `rejects: { draft: …, closed: … }` при `from: ['draft']` — `@ts-expect-error` (красный: без правки типа директива «неиспользуемая» — ошибка `tsc`).
2. MAN-12: отказ для статуса из `from` — строка нарушения с агрегатом, переходом, кодом, статусом (красный: нарушений нет).
3. MAN-12 повтора — существующий тест без правки текста (сохраняемое).
4. UC режим `test`: `execute` возвращает `OtherErrors.FAILED.err() as never` — `SERVER_INTERNAL`, в логе `error` с кодом и ERR-02, ничего не записано (красный: ответ `OTHER_FAILED`).
5. UC режим `production` — ответ `OTHER_FAILED`, в логе `warn` с тем же текстом.
6. UC отдаёт ошибку ядра вне `errors` (`VERSION_CONFLICT`) — ответ как есть, лог пуст.

Мутации — да.

## 7. Критерии приёмки фазы

Случаи зелёные; гейт фазы зелёный; spec критерии 6–7. Замер на копии open-school — в приёмке (одна копия на Ф1–Ф3; отступление от плана — в сдаче).

## 8. Документы

- `rules.md` MAN-12 — отказ для статуса из `from`; ERR-02 — уровень «type + runtime (вне `production` — `SERVER_INTERNAL`, в `production` — `warn`) + test».
- `guides/aggregate.md` — `rejects` только для статусов вне `from` (проверить формулировку).
- D-149 «Что сломано» — MAN-12, ERR-02 (Ф3 — фаза-вносящая); или своё решение: D-150 «Def не врёт» — **выбрано D-150**: другой предмет, одна запись на один смысл.
- `debt.md` — DEBT-12 удалён.

## 9. Комнаты

Комната менеджера; ревью — отдельной комнатой вместе с Ф2.

## Решено без человека

- Отдельное решение D-150, а не пункт D-149 → разные предметы; переиграть — слить.

## Вердикты

- **tech-lead:** согласен. **platform-architect:** согласен — замер open-school в приёмке. **test-designer:** согласен.

## Сдача

- Случаи 1–6 брифа — тесты: тип (`@ts-expect-error` в `aggregate-def.test.ts` и в фикстуре `def-checker.test.ts`), MAN-12 из `from`, три теста ERR-02 в `use-case-from-def.test.ts`. `tsc` чист — директивы срабатывают.
- `RejectsComplete`: `& { [X in F & string]?: never }`. `checkRejects`: одна проверка по ключам `rejects` (статус из `from` → «переход (from)», `to` повтора → «повтор (idempotent)»); признак DEBT-12 ушёл, запись снята.
- `UseCaseFromDef.declared` — после `run`, внутри `try`; ошибка ядра проходит.
- Документы: `rules.md` MAN-12, ERR-02; `guides/aggregate.md`; `concepts/errors.md` (схема, п. 2, 5); D-150, D-135 «Уточнено D-150».
- Гейт: первый прогон красный — комментарий в коде называл DEBT-12 (ARC-12: ссылка на снятый долг) и `res.error.code` у несуженного дженерика (TS2339); поправлено, повтор зелёный — 3975 тестов (вместе с правками ревью Ф1), 15 с.
- Мутации против `9dc708b`: 17, убито 17.
- Отступление: замер на копии open-school — в приёмке (одна копия на Ф1–Ф3), как сказано в § 7.
- Сомнения для ревью: `declared` сверяет код и с `CoreErrors` целиком — UC может вернуть любую ошибку ядра (`VERSION_CONFLICT`), как разрешает тип; не мешает ли это ловить ошибку, которую UC взял из ядра «не по делу».
