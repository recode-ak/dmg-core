import type { Clock } from '../app/context';
import type { PersonCaller } from '../kernel/caller/caller';
import type { Identified } from '../kernel/caller/caller.types';
import type { Timestamp } from '../kernel/time/timestamp';
import type { AwaitingBus } from './awaiting-bus';
import type { MemoryLogger } from './memory-logger';

/**
 * Порты, которые мир отдаёт сборке продукта, — подмножество портов сборки
 * каркаса `init` (`AppPorts`); свои порты продукт добавляет в фабрике.
 */
export type WorldPorts = {
  readonly bus: AwaitingBus;
  readonly logger: MemoryLogger;
  readonly clock: Clock;
};

/**
 * Человек мира: uuid — `personUuid` спецификации или `testUuid(key)`, `data` —
 * данные продукта как есть.
 */
export type WorldPerson<P> = {
  readonly key: string;
  readonly uuid: string;
  readonly data: P;
};

/**
 * Что мир получает от теста. Порядок: `app` → `seed` → `start`. Ядро не
 * знает ролей, хранилища и канала продукта: людей отдаёт `persons`, `Caller` —
 * резолвер продукта `caller`, данные пишет `seed`. `app` — первым полем
 * литерала: TypeScript выводит тип сборки `A` по порядку полей, и `seed`,
 * `start`, `caller` получают его готовым.
 */
export type WorldSpec<A, P, U extends Identified, W> = {
  /** Сборка продукта над портами мира. */
  readonly app: (ports: WorldPorts) => A;
  /** Опора: начальные часы и `T` выражений `time`; по умолчанию `TEST_NOW`. */
  readonly at?: Timestamp;
  /**
   * Сев: снимки (`world.rows`) в хранилище продукта. Мир здесь — без типа
   * субъекта `U`: так `U` выводится из `caller` при любом порядке полей.
   */
  readonly seed?: (world: W) => Promise<void>;
  /**
   * Запуск сборки (реакции, задания); возвращает остановку — синхронную или
   * асинхронную, `world.stop()` её ждёт. Нет — реакций нет.
   */
  readonly start?: (app: A) => (() => void) | (() => Promise<void>);
  /** Данные людей продукта по ключу; ядро их не читает. */
  readonly persons?: Readonly<Record<string, P>>;
  /**
   * uuid человека, где его держит продукт; нет — `testUuid(key)`. Зовётся для
   * всех `persons` один раз, до `app`, и приводится к строчным; не uuid или
   * повтор — исключение.
   * Сигнатура метода: стрелочное поле сделало бы мир инвариантным по `P`.
   */
  personUuid?(key: string, data: P): string;
  /** Резолвер продукта: `Caller` по uuid человека; роли — по засеянным данным. */
  readonly caller?: (app: A, uuid: string) => Promise<PersonCaller<U>>;
};

/**
 * Момент от опоры мира для `time`: `'T'` или `'T±<n><s|m|h|d>'`. Опечатка
 * (`'T-2D'`, типографский минус, пробел, дробь) — ошибка `tsc`; значение мимо
 * типа (`as`, JS, знак и префиксы `0x`/`0o`/`0b` у числа: `'T--2d'`) отвергает
 * проверка в рантайме.
 */
export type WorldTimeExpr =
  | 'T'
  | `T${'+' | '-'}${bigint}${'s' | 'm' | 'h' | 'd'}`;

/** Ожидающий слоя: `settled()` зовёт его после доставки шины. */
export type WorldWaiter = () => Promise<void>;
