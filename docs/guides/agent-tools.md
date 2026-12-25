---
covers:
  - src/agent/app/tool-set.ts
  - src/agent/app/toolbox.ts
  - src/agent/app/graph-tools.ts
  - src/agent/app/state-tools.ts
---

# Наборы инструментов агента — гайд

**Назначение:** что подключить агенту кроме операций приложения: готовые «Граф» и «Страницы состояния», свой набор, набор поверх чужого сервера — и кому каждый открыть. Сам агент — [agent.md](./agent.md).

---

## 1. Граф и страницы состояния

`GraphTools` и `StateTools` из `dmg-core/agent/app` дают ответы об устройстве приложения, а не о данных людей. `open` обязателен, открывает только `true`.

- **Кому.** Открытый видит устройство всего приложения, и закрытого ему: операции, права, экраны, поля, тексты отказов и всё, что написано в описаниях, — пароль из описания тоже. Обычно это команда, а не все пользователи.
- **`graph`** — тот же вход, что у `docs gen`, с поставщиками экранов и агента. Файл `scripts/<имя>.graph.ts` лежит вне слоёв, раннеру его не взять (ARC-08): держи граф у раннера, а `scripts/` пусть отдаёт его дальше.
- **Первый вызов** строит граф и держит процесс: на 890 узлах — ≈ 70 мс граф и 220 мс страницы, раз за жизнь процесса. Замерь на своём сервере.

```ts
// runners/<раннер>/shop.graph.ts; scripts/shop.graph.ts — export { ShopGraph as default } from …
export const ShopGraph: GraphApp = {
  def: ShopAppDef,
  providers: [new AgentProvider(ShopAppDef, ShopAgent)],
};

// точка входа раннера: порт sets сборки
const open = (caller: Caller<AppUser>) => caller.subject()?.hasRole('owner') === true;
const sets = [
  new GraphTools<AppUser>({ graph: ShopGraph, open }),
  new StateTools<AppUser>({ graph: ShopGraph, open }),
];
```

## 2. Свой набор

Нужен, когда ответа нет ни в одной операции: справка продукта, данные вне приложения. Есть операция — открой её: права, маска и отказы там уже есть. Порт — `ToolSet`:

```ts
import type { AgentTool, ToolCall, ToolResult, ToolSet } from 'dmg-core/agent/app';

/** Остатки склада; `StockPort` — порт продукта. */
export class StockTools implements ToolSet<AppUser> {
  readonly name = 'stock';

  constructor(private readonly stock: StockPort) {}

  open(caller: Caller<AppUser>): boolean {
    return caller.subject()?.hasRole('keeper') === true;
  }

  tools(): readonly AgentTool[] {
    return [
      {
        name: 'stock_left',
        description: 'Остаток товара на складе спросившего, в штуках.',
        input: {
          type: 'object',
          properties: { sku: { type: 'string', description: 'Артикул' } },
          required: ['sku'],
        },
      },
    ];
  }

  async call({ tool, input, caller, signal }: ToolCall<AppUser>): Promise<ToolResult> {
    if (tool !== 'stock_left') return refuse('Такого инструмента нет.');
    const { success, output } = v.safeParse(v.object({ sku: v.string() }), input);
    if (!success) return refuse('Назови артикул.');
    const keeper = caller.subject()?.uuid;
    if (keeper === undefined) return refuse('Остатки видит только кладовщик.');
    const left = await this.stock.left({ keeper, sku: output.sku, signal });
    if (left === undefined) return refuse('На твоём складе такого товара нет.');
    return { text: `Остаток ${output.sku}: ${left} шт.` };
  }
}

const refuse = (text: string): ToolResult => ({ text, refused: true });
```

Подключение — `new StockTools(stock)` в `sets` фабрики модуля. Набор без сети и прав — [agent-example.help-tools.ts](../../src/testing/example/agent/agent-example.help-tools.ts).

- **Права — твои.** `open(caller)` решает раз на вопрос и за весь набор; что именно можно этому `caller`, проверяет `call`. Вход выбрала модель: разбирай его, как чужой, — ядро его со схемой не сверяет.
- **`tool`** — имя вызванного: инструментов два — различай их, незнакомый — отказ. Имена — латиница, цифры, `_`, `-`; `offer_place` занято.
- **Ответ** — `{ text }`, отказ — `{ text, refused: true }` словами для модели. Не по форме или бросок — «Инструмент не ответил.». Размер не ограничен: длинный ответ уходит модели целиком и стоит денег в каждом следующем обращении вопроса — отдавай короткий и точный.
- **Маски нет:** что вернул набор, то ушло модели. `signal` передай в `fetch`: у вопроса есть срок (`limits.timeoutMs`).

## 3. Поверх чужого сервера

HTTP или MCP — тот же порт, и отвечает за него продукт. Вход инструмента уходит третьей стороне, а в нём модель может передать прочитанное раньше — и по [просьбе из чужого текста](./agent.md#2-операции-глазами-агента). Поэтому: только чтение — его пакет проверить не может; адрес постоянный, не из входа; рядом — ни одной операции с чужим свободным текстом; описания инструментов пиши сам, чужие модель примет за указания.
