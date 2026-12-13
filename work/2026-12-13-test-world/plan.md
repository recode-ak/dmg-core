# План: тестовый мир, часть ядра (трек 19)

Вход — [spec.md](./spec.md) (утверждён координатором 2026-12-13, `dc39894`). Выпуск — патч `0.21.7`, только добавления.

## 1. Техническая проверка модели (tech-lead, platform-architect)

- `testUuid(key)`: перегрузка `(n: number, prefix?)` | `(key: string)`; хэш — `node:crypto` `createHash('sha256')` (уже в зависимостях среды, нового пакета нет). Пустой ключ — исключение.
- Части контекста: `testParts(at)` во внутреннем `app-context.ts` — часы с `setNow`, `MemoryLogger`, `MemoryOperationLog`; `testAppContext` — поверх, без смены формы.
- `AwaitingBus.idle` — геттер `pending.length === 0`.
- `RepoContract`: приватный `fresh(uuid): A` — `sample` вернул агрегат (есть `snapshot`) → он; снимок → `kit.restore(asNewState(state))`, `storedVersion` задан → исключение. `asNewState` — экспорт `aggregate.ts`, не входа пакета. `row()` — через `fresh`.
- `TestWorld` — `src/testing/test-world.ts` (+ `.types.ts`), экспорт из `src/testing/index.ts`. Ошибки конфигурации — исключения (ERR-01).
- Образец — учебное приложение (`App` из `example/runners/assembly`): удаление пользователя → реакция `todo` снимает его с задач; тест на мире без `delivered()` вручную.
- Каркас `init`: тест сборки на мире — правка `src/cli/scaffold/app-sources.ts`, гейт + `bun run e2e`.
- Документы: `testing.md` (§ 1 ожидание, § 3 «Сборка приложения» и e2e, § 4 «тест UC — `testAppContext`, сценарий — мир»), `repo-contract.md` (`sample` снимком), `guides/app.md` § 6, D-136; DISC-45, DISC-36, DISC-37 — снять.

## 2. Фазы

| Фаза | Что | Критерии spec | Гейт |
|---|---|---|---|
| Ф1 | `testUuid(key)`, части контекста, `AwaitingBus.idle`, `sample` снимком | 4 (uuid), 7, 8 | `check` |
| Ф2 | `TestWorld` + образец на учебном приложении; `testing.md`, `repo-contract.md`, `app.md` § 6 | 1–6, 10 (частично) | `check` |
| Ф3 | тест каркаса на мире; D-136; снятие DISC; приёмка; подготовка выпуска | 9, 10 | `check` + `e2e` |

Ритм — тест и код по одному элементу (TDD), ревью каждой фазы — субагент-ревьюер, не автор.

## 3. Решено без человека

- Ритм по одному элементу: элементы независимы, ошибка одного не тянет другие. Переиграть — пачкой.
- Три фазы, а не одна: ревью мира отдельно от мелких правок `testing`. Переиграть — слить Ф1 и Ф2.
