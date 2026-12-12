# Бриф Ф2. `gen er --calls`

## 1. Цель и режим
`gen er <m>.<agg> <имя> --calls <модуль>.<uc>` даёт заготовку реакции, которая зовёт UC чужого модуля: Def с `calls`, реализация с `this.call`, `dependsOn` модуля — по маркеру. Режим: новое поведение; без флага — как в `0.20`.

## 2. Границы
Трогаем: `src/gen/gen-flags.ts`, `src/gen/cli.ts` (`GenArgs`, разбор), `src/gen/kinds/operation.ts` (`ReactionTemplate`, правки), `src/gen/kinds/module.ts` (маркер `dependsOn`), `src/gen/main.ts` (флаг у видов поставщиков), `src/gen/e2e.test.ts`. Не трогаем: `uc` и `job` с `--calls` (не обещано), контракт чужого модуля и его UC (решение их автора).

## 3. Было → станет
- `GenFlags` — только флаги без значения → ещё `--calls <значение>`, повторяемый; значение — `<модуль>.<uc>` (kebab-case имени UC, как у `gen uc`).
- `gen module`: `dependsOn: []` → `dependsOn: [\n    // gen:defs:dependsOn\n  ]`.
- ER с `--calls`: контракт — `calls: [<Uc>UcDef, …]`, импорт из `<домен чужого>/contract` (`layout.domainImport(чужой, каталог er)` + `/contract`); реализация — `react(event, _uow, caller, trace)`: `const input: InputOf<typeof <Uc>UcDef> = {}` с TODO «вход из события», `this.call(…, input, caller, trace)`, `if (!res.ok) return res;` (ERR-06), TODO операции домена, `return ok()`. Правки: паспорт модуля — импорт `<Чужой>ModuleDef` из контракта чужого (`// gen:defs:imports`) и строка в `// gen:defs:dependsOn` — одной группой (нет маркера — обе «Вставь вручную»). Подсказка: вызываемому UC — `'system'` в `callers` (D-43) и Def в контракте модуля (`contract.ts`, D-45).
- Отказы (`GenError`, до записи): `--calls` у вида не `er` (свои и поставщиков); значение не `<модуль>.<uc>`; модуль — свой (UC своего модуля ER не зовёт — операция домена); нет `contract.ts` чужого модуля; флаг без значения.

## 4. Что уже есть
`kindNames('uc', name)` — имя Def; `layout.domainImport`; правки по маркерам с `group` (`PlannedEdit.group`); образец вызова — `AssignTaskUc.fetch` учебного `todo`; образец входа с типом Def — `inputConst` шаблона UC.

## 5. Контракты
- `GenFlags.calls: readonly string[]`.
- `GenArgs.calls?: readonly { module: string; uc: string }[]`.
- Маркер `// gen:defs:dependsOn` — в списке маркеров `gen.md`.

## 7. Случаи
1. Разбор: `--calls users.get-user` → `{ module: 'users', uc: 'get-user' }`; повтор — два; без значения, `users`, `a.b.c` — отказ (unit, `gen-flags.test.ts`/`cli.test.ts`).
2. `--calls` у `uc`, `job`, `module` и вида поставщика — отказ с подсказкой (unit, `cli.test.ts`, `main.test.ts`).
3. Контракт ER: `calls`, импорт из контракта чужого — с `domainImport` и относительный (unit, `operation.test.ts`).
4. Реализация ER: `this.call`, возврат `Err`, импорты (unit).
5. Правки паспорта: импорт и `dependsOn` одной группой; подсказка про `'system'` и контракт (unit).
6. Свой модуль, нет контракта чужого — отказ (unit).
7. `gen module` — маркер `dependsOn` (обновить существующие ожидания).
8. Сквозной e2e: срез с `er --calls` на UC создания длинного модуля (вход пуст) после подсказанных шагов (Def в контракт, `'system'` в `callers`) проходит biome, tsc, тесты, `ArchChecker` (`e2e.test.ts`).

## 8. Критерии приёмки фазы
Критерий spec 5; `bun test src/gen` зелёный; гейт фазы. Правила: MAN-05, ERR-06, ARC-04 (зависимость — `dependsOn`), D-43, D-45.

## 9. Документы
`docs/reference/gen.md` — строка `gen er` (флаг `--calls`), маркер `// gen:defs:dependsOn`, флаги в шапке usage; `docs/guides/event-reaction.md` — строкой «заготовка: `gen er … --calls`», если гайд говорит о генераторе.

## 13. Риски, решено без человека
- Вход вызова — константа с типом входа UC: при непустом входе чужого UC tsc показывает поля к заполнению — заготовка проходит `check` без правок только при пустом входе; иначе — указатель tsc, а не приведение типа (приведение спрятало бы недостающее поле до `INPUT_VALIDATION` в работе) → переиграть: `{} as InputOf<…>`.
- `--calls` не правит чужой модуль (`callers`, `contract.ts`) — это решение автора модуля; печатается подсказка → переиграть: правка по маркеру, если появится маркер контракта.
- Повторяемый флаг (несколько вызовов) — дёшево и естественно для `calls: [...]`.

## 14. Сдача
- **Статус:** готово. Кр. 5.
- **Сделано:** `GenFlags.calls` (повторяемый `--calls <значение>`), `GenArgs.calls`, `CalledUc`, `parseCalls` и `CALLS_ONLY_ER` (`cli.ts`); отказ у видов поставщиков (`main.ts`); проверка контракта чужого модуля и kebab-case (`validate.ts`); `ReactionTemplate` — `calls`, `callingImplementation` с `this.call` и возвратом `Err`, правки `dependsOn` группой, подсказка `calledNote`; маркер `// gen:defs:dependsOn` в заготовке модуля; usage.
- **Отступления от брифа:** e2e-проба `probeApp` получила `entry: 'contract'`, как каркас `init` (`project-files.ts`): без него `ArchChecker` по умолчанию ждёт `index.ts` чужого модуля и считал импорт из `contract` нарушением ARC-04. Имена в `react` — по UC (`getUserInput`, `getUser`), а не `input`/`called`: при нескольких `--calls` не конфликтуют.
- **Проверки:** `bun test src/gen` — 343 pass; e2e-срез `gen` (biome, tsc, тесты, ArchChecker) — зелёный; гейт `check` + `e2e` — зелёный.
- **Крайние случаи:** флаг без значения и со следующим флагом вместо значения; формы `users`, `users.a.b`, `.x`, `x.`; свой модуль; нет контракта; вид поставщика; относительный импорт и `domainImport`; переносы: unit — короткий вариант; e2e (длинное имя реакции, правки ревью) — перенос `_event`, третий вариант входа (`InputOf<\n typeof …\n>`), перенос `if` и `this.call`; второй вариант входа (`=\n {}`) biome не проверен — только формой в коде.
- **Удалённых тестов нет.**
- **Сомнения:** вход вызова `{}` — при непустом входе чужого UC заготовка не проходит tsc до заполнения (решено в § 13); альтернатива — приведение типа, цена — ошибка входа уходит в работу.
