import { expect, it, describe as suite } from 'bun:test';
import type { EventBus } from '../app/events/event-bus';
import type { EventEnvelope } from '../app/events/event-envelope';
import { TaskEvents } from './example/platform/domain/todo/task/task.events';
import { testEnvelope } from './test-envelope';
import { testUuid } from './test-uuid';

/** Шина одного случая. */
export type EventBusHandle = {
  readonly bus: EventBus;
  /** Журнал опубликованного, если шина его ведёт. */
  readonly published?: readonly EventEnvelope[];
};

export type EventBusKit = {
  readonly name: string;
  open(): EventBusHandle;
  /** `false` — шина никому не доставляет (только запоминает). */
  readonly delivers: boolean;
};

export type EventBusScenario = {
  readonly name: string;
  run(): Promise<void>;
};

const task = { taskId: testUuid(1), ownerId: testUuid(2) };
const created = () =>
  testEnvelope(TaskEvents.created, { ...task, title: 'Купить хлеб' });
const completed = () => testEnvelope(TaskEvents.completed, task);

/** Обработчик завершается заметно позже вызова — без таймеров. */
async function later(steps = 50): Promise<void> {
  for (let i = 0; i < steps; i++) await Promise.resolve();
}

/** Сбой обработчика шина вправе бросить из `deliver` — случаю важно не это. */
const settle = (run: Promise<void>): Promise<void> => run.catch(() => {});

type Case = readonly [string, (handle: EventBusHandle) => Promise<void>];

const DELIVERING: readonly Case[] = [
  [
    'deliver дождался всех подписчиков',
    async ({ bus }) => {
      const done: string[] = [];
      bus.subscribe(TaskEvents.created, async () => {
        await later();
        done.push('первый');
      });
      bus.subscribe(TaskEvents.created, async () => {
        await later(100);
        done.push('второй');
      });
      await bus.deliver(created());
      expect(done).toEqual(['первый', 'второй']);
    },
  ],
  [
    'deliver зовёт подписчиков, не дожидаясь друг друга',
    async ({ bus }) => {
      let release = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      bus.subscribe(TaskEvents.created, () => released);
      bus.subscribe(TaskEvents.created, async () => release());
      const outcome = await Promise.race([
        bus.deliver(created()).then(() => 'дошло до всех'),
        later(1000).then(() => 'второй ждёт первого'),
      ]);
      expect(outcome).toBe('дошло до всех');
    },
  ],
  [
    'deliver не зовёт помеченных реакциями',
    async ({ bus }) => {
      const got: string[] = [];
      bus.subscribe(
        TaskEvents.created,
        async () => {
          got.push('реакция');
        },
        'reaction',
      );
      bus.subscribe(TaskEvents.created, async () => {
        got.push('подписчик');
      });
      await bus.deliver(created());
      expect(got).toEqual(['подписчик']);
    },
  ],
  [
    'deliver зовёт только подписчиков этого события, с тем же конвертом',
    async ({ bus }) => {
      const got: unknown[] = [];
      bus.subscribe(TaskEvents.completed, async (e) => {
        got.push('чужой', e);
      });
      bus.subscribe(TaskEvents.created, async (e) => {
        got.push(e);
      });
      const sent = created();
      await bus.deliver(sent);
      expect(got).toEqual([sent]);
    },
  ],
  [
    'сбой одного не лишает остальных, deliver дожидается их',
    async ({ bus }) => {
      const done: string[] = [];
      bus.subscribe(TaskEvents.created, async () => {
        throw new Error('сбой подписчика');
      });
      bus.subscribe(TaskEvents.created, async () => {
        await later();
        done.push('сосед');
      });
      await settle(bus.deliver(created()));
      expect(done).toEqual(['сосед']);
    },
  ],
  [
    'publish зовёт и реакции, и подписчиков',
    async ({ bus }) => {
      const got: string[] = [];
      bus.subscribe(
        TaskEvents.created,
        async () => {
          got.push('реакция');
        },
        'reaction',
      );
      bus.subscribe(TaskEvents.created, async () => {
        got.push('подписчик');
      });
      bus.publish(created());
      // `publish` вправе доставить позже: порт не требует звать внутри вызова.
      await later();
      expect(got).toEqual(['реакция', 'подписчик']);
    },
  ],
  [
    'отписка снимает помеченного',
    async ({ bus }) => {
      const got: string[] = [];
      const off = bus.subscribe(
        TaskEvents.created,
        async () => {
          got.push('реакция');
        },
        'reaction',
      );
      off();
      bus.publish(created());
      await bus.deliver(created());
      await later();
      expect(got).toEqual([]);
    },
  ],
  [
    'deliver не пишет чужое событие в журнал опубликованного',
    async ({ bus, published }) => {
      bus.publish(created());
      await bus.deliver(completed());
      expect(
        published?.map((e) => e.name) ?? [TaskEvents.created.name],
      ).toEqual([TaskEvents.created.name]);
    },
  ],
];

const RECORDING: readonly Case[] = [
  [
    'publish запомнен, deliver — нет; никого не зовут и не бросают',
    async ({ bus, published }) => {
      const got: string[] = [];
      bus.subscribe(TaskEvents.created, async () => {
        got.push('позван');
      });
      bus.publish(created());
      await bus.deliver(completed());
      await bus.deliver(created());
      expect(published?.map((e) => e.name)).toEqual([TaskEvents.created.name]);
      expect(got).toEqual([]);
    },
  ],
];

/**
 * Контракт шины событий: `publish`, `deliver` и признак «реакция».
 * `scenarios()` — для проверки мутантами, `describe()` регистрирует их.
 */
export function eventBusContract(kit: EventBusKit): {
  describe(): void;
  scenarios(): readonly EventBusScenario[];
} {
  const scenarios = (): readonly EventBusScenario[] =>
    (kit.delivers ? DELIVERING : RECORDING).map(([name, run]) => ({
      name,
      run: () => run(kit.open()),
    }));
  return {
    scenarios,
    describe(): void {
      suite(kit.name, () => {
        for (const scenario of scenarios()) it(scenario.name, scenario.run);
      });
    },
  };
}
