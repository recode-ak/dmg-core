# Ф2 — прогоны теста формы (DISC-74)

Команда — `bun test src/cli/launch/launch-catalog.test.ts -t "формы основы"` (зелёный — `-t "DISC-74"`, блок целиком); основа — `65f3db3` (бриф) + рабочее дерево шага; красный не коммитится ([реализация](../../../../docs/product/processes/stages/implementation.md#правила)).

## 1. Тест, разметка полей, источники у спрошенных — красный ровно на 5

```
"docs/product/product-description.md «Лист ценностей» / Назначение: нет источника",
"docs/product/product-description.md «Лист ценностей» / Чувствительное: нет источника",
"docs/product/personas.md «Файл персоны» / Чего хочет: нет источника",
"docs/product/personas.md «Оглавление персон» / Источник и дата: нет источника",
"docs/product/personas.md «Оглавление персон» / Оси: нет источника",
```

## 2. Решения по полям, «Термины» — красный только «листа нет» (TDн1)

```
"docs/product/product-description.md «Лист продукта» / Термины: вопрос дорожной карты: листа processes/roadmap.md нет",
"docs/product/product-description.md «Лист ценностей» / Чувствительное: вопрос дорожной карты: листа processes/roadmap.md нет",
```

Промежуточно (до правки цитаты): «Чего боится: цитаты «чего он боится» нет в шаге «Персоны»» — вопрос 3 переписан, цитата поля поправлена: тест поймал рассинхрон формы и вопроса.

## 3. `processes/roadmap.md` — зелёный

```
 40 filtered out
 0 fail
 11 expect() calls
Ran 11 tests across 1 file. [20.00ms]
```

Коммит — `dc38af4`; гейт `flock … bun run check` — 3949 pass, 0 fail (база 3938 + 11), `docs --check` — 109 документов, нарушений нет; 17 с.
