---
covers:
  - src/kernel/fields/**
  - src/kernel/schema/**
---

# State — гайд

**Назначение:** схема entity агрегата — единственное место структуры его состояния: `<domain>/<m>/<a>/<a>.state.ts`.

---

## 1. Когда применять

- Описываешь, из чего состоит агрегат: поля, статус, value object (VO).
- VO, который нужен только этому агрегату (у задачи — `TaskAssignmentVo`), лежит в том же файле. VO, общий для модуля, — в `<m>/shared/`, общий для приложения — в `kernel` приложения (`gen.kernel`, D-106; [naming.md](../reference/naming.md) §2).
- Вложенная сущность — часть агрегата со своей идентичностью (на неё ссылаются по id): `uuid: F.uuid('<кого>')`, без своих дат; лежит в том же файле, имя — `<X>Entity`.
- Правила переходов и запреты сюда не пишутся: им место в Ar и Policy ([aggregate.md](./aggregate.md), [policy.md](./policy.md)).
- Для вывода UC схему не копируй: DTO выводится из state через `v.pick`/`v.omit` (DOM-11).

## 2. Команда

`dmg-core gen aggregate <m>.<a> --write` создаёт `<a>.state.ts` вместе со всеми артефактами агрегата: events, errors, Ar, Policy, repo. Заполни TODO полями и замени заглушку статуса. Поля — `F.*` из `dmg-core` (описание из метки, DOM-11): `F.string(label)` — непустая строка, `F.int(label)`, `F.boolean(label)`, `F.picklist([...], label)`, `F.uuid('<кого>')` — ссылка на сущность, `F.timestamp('<чего>')` — момент (DOM-12); необязательное — `v.optional(F.*)`; персональные данные — `F.sensitive(F.*)`: в логе операций значение скрыто ([oplog.md](../reference/oplog.md), D-86); секрет, который обратно не читает никто, — `F.secret(F.*)` (D-116): какую метку брать — [oplog.md](../reference/oplog.md) §2 (D-117); прочее — `valibot` с `v.description`. Смысл поля для человека — подпись, подсказка, пример — последним аргументом `F.*`: `F.string('Название потока', { label: 'Название', hint: 'Как поток увидят ученики', example: 'JS-2026 весна' })`; для любой схемы — `F.meaning(schema, смысл)`, на схеме с `transform` — до него, иначе JSON Schema его не видит; вход UC уточняет смысл тем же `F.meaning` поверх поля сущности; у `F.sensitive` и `F.secret` примера нет — определение бросает (D-119). Генератору нужен паспорт `<m>.module.ts` ([module.md](./module.md)).

## 3. Образец

- [task.state.ts](../../src/testing/example/platform/domain/todo/task/task.state.ts): `TaskState`, `TaskStatus` и `TaskAssignmentVo` — у каждого одно имя и для схемы, и для типа; необязательные поля (`completedAt`, `assignment`) — `v.optional` с описанием.
- [task.state.test.ts](../../src/testing/example/platform/domain/todo/task/task.state.test.ts): «принимает / отклоняет» для VO и статуса, даты — числами, описания у всех полей.
- [state.ts](../../src/testing/example/platform/domain/todo/state.ts): реэкспорт схем state для своего прикладного слоя (репозиторий, выход query). Наружу модуля state не выходит: остальной код получает форму данных из контракта (D-45).

## 4. Чеклист правил

- DOM-11 — базовые поля только через `...BaseEntityFields`, остальные идентификаторы — `F.uuid('<кого>')`, в том числе `uuid` вложенной сущности. Свои `v.uuid()` запрещены.
- DOM-12 — даты через `F.timestamp`. `v.isoDateTime`, `v.isoTimestamp`, `v.isoDate` и `v.isoTime` не используются.
- MAN-02 — `description` у каждого свойства, включая ветки `variant` и `v.optional`. Даёт его `F.*` или `v.description`; смысл поля (D-119) его не заменяет.
- DOM-20 — тексты смысла поля и сообщения проверок — нейтрально к каналу, без эмодзи и разметки, с точки зрения пользователя.
- DOM-01 — state импортируют только Ar своего агрегата, Def контрактов своего модуля и репозиторий; остальные идут через доменный API.
- DOM-13 — у VO нет `createdAt`/`updatedAt` и идентичности.
- CODE-01 — файл `<a>.state.ts`, схема `<A>State`, имена VO по [naming.md](../reference/naming.md) §1.

## 5. Типичные ловушки

- **Чужая схема ради `uuid`.** `UserState.entries.uuid` создаёт зависимость от state другого модуля. Правильно: `F.uuid('исполнителя')`.
- **Текст проверки поля — для человека.** DTO команд выводятся из state, поэтому сообщение проверки поля (`v.minLength(3, '…')`) уходит во вход UC и его видит каждый канал: пиши его по DOM-20, как смысл поля. Ошибки решений по состоянию — слой ошибок (`ErrorDef.define`), не сообщения проверок.
- **Сырые данные через экспортированную схему.** Репозиторий разбирает `<A>ArDef.state`: только в нём работает фолбэк `updatedAt = createdAt` для старых записей (D-36). Через `<A>State` такие записи не пройдут схему.
- **Два `optional` вместо ветки.** Если набор полей зависит от вида, это `v.variant` по полю-дискриминатору, а не несколько `optional`: схема должна проверять инвариант.

## 6. Как тестировать

Для каждого VO и статуса проверь через `v.safeParse`, что допустимое значение принимается, а недопустимое отклоняется. Тесты — 10–20 строк ([testing.md](../reference/testing.md), TST-04). Описания полей проверяет `ArchChecker` по паспорту модуля ([todo.module.test.ts](../../src/testing/example/platform/domain/todo/todo.module.test.ts)). Фолбэк `updatedAt` проверяй разбором через `<A>ArDef.state`, а не `<A>State`. Логику переходов тестируй в Ar, а не в state.
