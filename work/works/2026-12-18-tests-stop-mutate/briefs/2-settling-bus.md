# Бриф Ф2: ожидание над любой шиной

Шляпы: tech-lead ядра (`testing`), platform-architect, test-designer. Триггеры data-keeper и security-auditor — нет.

## 1. Цель и режим

Тест ждёт реакции на любой `EventBus` (в том числе боевой `InProcEventBus`), а доставку, снимок подписчиков и ошибку обработчика ведёт сама шина. Режим — новое поведение.

## 2. Границы

- Новое: `src/testing/settling-bus.ts`, тест рядом; экспорт `src/testing/index.ts`.
- Вне фазы: `AwaitingBus`, `MemoryBus`, `TestWorld` — поведение прежнее (`dmg-ui` берёт `AwaitingBus`: `acceptance-world`, `example-world` — координатор, 2026-12-18).
- Поиск мест по признаку: `git grep -n "AwaitingBus\|delivered()\|ожидани.* шин" -- docs` → `testing.md:21`, `:66`; `job.md` § 7 «Остановка в тесте» (Ф1 уже называет `SettlingBus`).

## 3. Было → станет

Было: ожидание есть только у `AwaitingBus` (своя доставка `MemoryBus`, обработчик глушится, `delivered()` бросает первую ошибку). Станет: `new SettlingBus(inner)` — обёртка над любой шиной.

## 4. Что уже есть

`AwaitingBus` (`src/testing/awaiting-bus.ts`) — образец ожидания (`pending`, `delivered()` по кругу, `idle`); `SettlingEventBus` open-school (`runners/assembly/src/testing/settling-event-bus.ts`) — тот же смысл в продукте, его снимает «Подъём». Тест-образец — `awaiting-bus.test.ts` (`envelope`, `later`).

## 5. Контракты

```ts
class SettlingBus implements EventBus {
  constructor(inner: EventBus);
  publish(envelope): void;            // inner.publish
  subscribe(def, handler): () => void; // inner.subscribe с обёрткой: запомнить исход
  get idle(): boolean;                 // нет незабранных обработчиков
  delivered(): Promise<void>;          // ждёт всех, пока появляются новые; не бросает
}
```

| Использование | Итог |
|---|---|
| обработчик отказал (промис) | исход — у внутренней шины (`InProcEventBus` — `logger.error`); `delivered()` не бросает |
| обработчик бросил синхронно | бросок уходит во внутреннюю шину как прежде (её `deliver` ловит) — в `pending` не попадает |
| отписка | отписка внутренней шины |

## 6. Случаи

Ритм — пачкой (образец есть). Уровень — модульный.

1. Над `InProcEventBus` + `MemoryLogger`: обработчик завершается позже — `delivered()` дожидается; красный: модуля нет.
2. Цепочка: обработчик публикует следующее событие — `delivered()` ждёт и его обработчик.
3. Обработчик отказывает — `delivered()` не бросает, в логе — `error` источника `event-bus` с именем события; соседний обработчик отработал.
4. `idle`: до публикации — `true`; после — `false`; после `delivered()` — `true`.
5. Отписка — обработчик больше не зовётся.

Мутации — да (логика ожидания).

## 7. Критерии приёмки фазы

Случаи зелёные; гейт фазы зелёный; spec критерий 5.

## 8. Документы

`testing.md:21` — ожидание над любой шиной — `SettlingBus`; D-149 «Подъём» п. 4 — имя `SettlingBus`. `bun run docs:impact src/testing/settling-bus.ts src/testing/index.ts`.

## 9. Комнаты

В комнате брифа (менеджер); ревью — вместе с Ф3.

## Решено без человека

- Синхронный бросок обработчика не ждётся — его ловит внутренняя шина; переиграть — `try` в обёртке.

## Вердикты

- **tech-lead:** согласен — границы, контракт.
- **platform-architect:** согласен — `AwaitingBus` не меняется; новое понятие одно.
- **test-designer:** согласен — случаи 1–5.

## Сдача

- Случаи брифа — 5 тестов `settling-bus.test.ts` над `InProcEventBus`; экспорт из `dmg-core/testing`; `testing.md` — строка о `SettlingBus`; D-149 — пункт, «Отвергнуто» (режим `AwaitingBus`), «Подъём» п. 4.
- `AwaitingBus` не тронут (dmg-ui берёт его в acceptance- и example-world).
- Гейт — общий с Ф3: зелёный, 3975 тестов (с правками ревью Ф1).
- Мутации — `--all` по файлу: 5, убито 5 (600 с — ожидание замка соседнего окна).
- Отступлений нет. Сомнение для ревью: упавшая реакция в `delivered()` не всплывает — ошибку уже пишет шина (`error` в лог), тест это фиксирует.
