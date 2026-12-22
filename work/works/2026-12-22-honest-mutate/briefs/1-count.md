# Бриф фазы 1 — счёт (DISC-95, DISC-93)

Контракты, случаи 1–9, документы — [spec](../spec.md) «Фаза 1 — счёт»; здесь не повторяются.

- **Ритм:** пачкой — все случаи тестами, красный, затем код.
- **Тесты:** `src/cli/mutate/mutants.test.ts` (случай 3), `src/cli/mutate-command.test.ts` (1, 2, 4–9; образец — `setup` там же).
- **Код:** `src/cli/mutate/mutants.ts` (`parses`), `src/cli/mutate-command.ts` (`TestRun`, исходы, вывод, `--report`, `ProcessRunner`, шапка, JSDoc).
- **Границы, места правки:** вызовы `test(` и тип результата прогона тестов — `git grep -n "MutateRunner\|ProcessRunner" -- src`; знание о «Пробелах» и исходах — `git grep -n "пропущено: \|отсеяно типами" -- src docs`.
- **Случаи:** мутации изменённых строк после гейта — фаза меняет ветвления.
