/**
 * Приложение с внешним модулем: свой `orders/placeOrder` зовёт `stock/reserve`
 * внешнего; у внешнего — агрегат, UC и ошибка агрегата.
 */
import * as v from 'valibot';
import {
  AggregateDef,
  AppDef,
  allowAll,
  BaseEntityFields,
  ErrorDef,
  ModuleDef,
  UseCaseDef,
} from '../index';

const ItemErrors = ErrorDef.define('ITEM', {
  OUT_OF_STOCK: {
    kind: 'conflict',
    label: 'Нет в наличии',
    description: 'Товар кончился.',
  },
});

const ItemArDef = AggregateDef.define({
  name: 'item',
  label: 'Позиция',
  description: 'Позиция склада.',
  state: v.object(BaseEntityFields),
  events: {},
  errors: ItemErrors,
});

const ReserveUcDef = UseCaseDef.define({
  name: 'reserve',
  label: 'Занять',
  description: 'Занимает позицию.',
  type: 'command',
  aggregate: ItemArDef,
  callers: ['user', 'system'],
  policy: allowAll,
  input: v.object({}),
  output: v.object({}),
  errors: [ItemErrors.OUT_OF_STOCK],
});

const stock = {
  name: 'stock',
  label: 'Склад',
  description: 'Модуль другого приложения.',
  dependsOn: [],
  aggregates: [ItemArDef],
  useCases: [ReserveUcDef],
  reactions: [],
  jobs: [],
} as const;

const OrderArDef = AggregateDef.define({
  name: 'order',
  label: 'Заказ',
  description: 'Заказ.',
  state: v.object(BaseEntityFields),
  events: {},
  errors: {},
});

const PlaceUcDef = UseCaseDef.define({
  name: 'place',
  label: 'Оформить',
  description: 'Оформляет заказ.',
  type: 'command',
  aggregate: OrderArDef,
  callers: ['user'],
  policy: allowAll,
  calls: [ReserveUcDef],
  input: v.object({}),
  output: v.object({}),
  errors: [ItemErrors.OUT_OF_STOCK],
});

/**
 * Приложение `shop`; `external`, `suppliedBy` и `ownerApp` — значения признаков
 * у модуля `stock`.
 */
export function shopWithStock(
  external = true,
  suppliedBy?: string,
  ownerApp?: string,
) {
  const StockModuleDef = ModuleDef.define({
    ...stock,
    external,
    ...(suppliedBy === undefined ? {} : { suppliedBy }),
    ...(ownerApp === undefined ? {} : { ownerApp }),
  });
  const OrdersModuleDef = ModuleDef.define({
    name: 'orders',
    label: 'Заказы',
    description: 'Свой модуль.',
    dependsOn: [StockModuleDef],
    aggregates: [OrderArDef],
    useCases: [PlaceUcDef],
    reactions: [],
    jobs: [],
  });
  return AppDef.define({
    name: 'shop',
    label: 'Магазин',
    description: 'Приложение с внешним складом.',
    modules: [OrdersModuleDef, StockModuleDef],
  });
}

const ReleaseUcDef = UseCaseDef.define({
  name: 'release',
  label: 'Освободить',
  description: 'Освобождает позицию.',
  type: 'command',
  aggregate: ItemArDef,
  callers: ['system'],
  policy: allowAll,
  input: v.object({}),
  output: v.object({}),
  errors: [ItemErrors.OUT_OF_STOCK],
});

const own = (
  name: string,
  calls: readonly (typeof ReserveUcDef | typeof ReleaseUcDef)[],
) =>
  UseCaseDef.define({
    name,
    label: name,
    description: 'Свой вызов склада.',
    type: 'command',
    aggregate: OrderArDef,
    callers: ['user'],
    policy: allowAll,
    calls,
    input: v.object({}),
    output: v.object({}),
    errors: [ItemErrors.OUT_OF_STOCK],
  });

/**
 * Две операции внешнего модуля: `place` зовёт `reserve`, `cancel` — `release`,
 * `recount` — обе; `reports` только объявил `dependsOn`.
 */
export function shopWithTwoStockOperations(external = true) {
  const StockModuleDef = ModuleDef.define({
    ...stock,
    useCases: [ReserveUcDef, ReleaseUcDef],
    external,
  });
  const OrdersModuleDef = ModuleDef.define({
    name: 'orders',
    label: 'Заказы',
    description: 'Свой модуль.',
    dependsOn: [StockModuleDef],
    aggregates: [OrderArDef],
    useCases: [
      own('place', [ReserveUcDef]),
      own('cancel', [ReleaseUcDef]),
      own('recount', [ReserveUcDef, ReleaseUcDef]),
    ],
    reactions: [],
    jobs: [],
  });
  const ReportsModuleDef = ModuleDef.define({
    name: 'reports',
    label: 'Отчёты',
    description: 'Объявил зависимость и ничего не зовёт.',
    dependsOn: [StockModuleDef],
    aggregates: [],
    useCases: [],
    reactions: [],
    jobs: [],
  });
  return AppDef.define({
    name: 'shop',
    label: 'Магазин',
    description: 'Приложение с внешним складом.',
    modules: [OrdersModuleDef, StockModuleDef, ReportsModuleDef],
  });
}
