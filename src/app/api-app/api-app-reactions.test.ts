import { describe, expect, it } from 'bun:test';
import { EventReactionDef } from '#core/domain/contracts/event-reaction-def';
import {
  type AnyModuleDef,
  ModuleDef,
} from '#core/domain/contracts/module-def';
import type { OperationRef } from '#core/kernel/caller/caller';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import type { DomainError } from '#core/kernel/errors/error';
import { ok, type Result } from '#core/kernel/result/result';
import { TaskEvents } from '#core/testing/example/platform/domain/todo/task/task.events';
import {
  expectErr,
  expectOk,
  MemoryBus,
  testAppContext,
  testEnvelope,
  testUuid,
} from '#core/testing/index';
import type { ModuleDeps } from '../context';
import type { EventBus } from '../events/event-bus';
import type { FeedApi } from '../feed/feed.types';
import { ModuleFromDef } from '../module/module-from-def';
import { ReactionFromDef } from '../reaction/reaction-from-def';
import { ApiApp } from './api-app';
import type { ModuleFactory } from './api-app.types';

type On = readonly [
  typeof TaskEvents.completed,
  ...(typeof TaskEvents.archived)[],
];

const reaction = (name: string, on: On = [TaskEvents.completed]) =>
  EventReactionDef.define({
    name,
    label: name,
    description: `Реакция ${name} для проверки входа читателя.`,
    on,
    touches: [],
    emits: [],
  });

const First = reaction('first');
const Second = reaction('second');
const Third = reaction('third', [TaskEvents.completed, TaskEvents.archived]);

const moduleDef = (
  name: string,
  dependsOn: readonly AnyModuleDef[],
  reactions: readonly (typeof First)[],
) =>
  ModuleDef.define({
    name,
    label: name,
    description: `Модуль ${name} для проверки входа читателя.`,
    dependsOn,
    aggregates: [],
    useCases: [],
    reactions,
    jobs: [],
  });

const Base = moduleDef('base', [], [First, Second]);
const Top = moduleDef('top', [Base], [Third]);

/** Что исполнялось и чем ответить. */
function probe(bus?: EventBus) {
  const calls: string[] = [];
  const answers = new Map<string, Result<void, DomainError>>();
  const impl = (def: typeof First) =>
    class extends ReactionFromDef<typeof First, ModuleDeps> {
      constructor(deps: ModuleDeps, module: AnyModuleDef) {
        super(def, deps, module);
      }

      protected async react() {
        calls.push(def.name);
        return answers.get(def.name) ?? ok();
      }
    };
  const factory = (
    def: ReturnType<typeof moduleDef>,
    reactions: readonly (typeof First)[],
  ): ModuleFactory<never> => ({
    def,
    create: (deps) =>
      new ModuleFromDef(
        def,
        {
          useCases: {},
          reactions: Object.fromEntries(
            reactions.map((r) => [r.name, impl(r)]),
          ),
          jobs: {},
        },
        deps,
      ),
  });
  const ctx = testAppContext();
  // Фабрики — в обратном порядке: порядок ответа — сборки, а не входа.
  const app = bus === undefined ? ctx.app : { ...ctx.app, bus };
  const api = new ApiApp<never>(app, [
    factory(Top, [Third]),
    factory(Base, [First, Second]),
  ]);
  return { api, ctx, calls, answers };
}

const completed = () =>
  testEnvelope(TaskEvents.completed, {
    taskId: testUuid(1),
    ownerId: testUuid(2),
  });

const ref = (module: string, name: string): OperationRef => ({
  kind: 'eventReaction',
  module,
  name,
});

/** Не зовётся: только проверка типов. */
function _wrongCalls(api: ApiApp<never>, bus: EventBus): void {
  // @ts-expect-error признак подписки — только 'reaction'
  bus.subscribe(TaskEvents.completed, async () => {}, 'other');
  // @ts-expect-error реакция без конверта не зовётся
  void api.react(ref('base', 'first'));
}

describe('ApiApp: реакции без Inbox', () => {
  it('reactionsTo — реакции события в порядке сборки модулей', () => {
    const { api } = probe();

    expect(api.reactionsTo(TaskEvents.completed.name)).toEqual([
      ref('base', 'first'),
      ref('base', 'second'),
      ref('top', 'third'),
    ]);
  });

  it('второе событие реакции: названа, исполнена, шиной через deliver не звана', async () => {
    const bus = new MemoryBus();
    const { api, calls } = probe(bus);
    const archived = testEnvelope(TaskEvents.archived, {
      taskId: testUuid(1),
      ownerId: testUuid(2),
    });
    api.subscribe();

    expect(api.reactionsTo(archived.name)).toEqual([ref('top', 'third')]);
    await bus.deliver(archived);
    expect(calls).toEqual([]);
    expectOk(await api.react(ref('top', 'third'), archived));
    expect(calls).toEqual(['third']);
  });

  it('reactionsTo незнакомого события — пусто', () => {
    const { api } = probe();

    expect(api.reactionsTo(TaskEvents.created.name)).toEqual([]);
  });

  it('defs — объекты Def модулей в порядке сборки', () => {
    const feed: FeedApi = probe().api;

    expect(feed.defs).toHaveLength(2);
    expect(feed.defs[0]).toBe(Base);
    expect(feed.defs[1]).toBe(Top);
  });

  it('react зовёт одну названную реакцию и пишет её в журнал', async () => {
    const { api, ctx, calls } = probe();
    const envelope = completed();

    expectOk(await api.react(ref('base', 'second'), envelope));

    expect(calls).toEqual(['second']);
    expect(ctx.oplog.records).toHaveLength(1);
    expect(ctx.oplog.records[0]).toMatchObject({
      module: 'base',
      op: 'second',
      kind: 'eventReaction',
    });
  });

  it('react с тем же eventId исполняет снова, доставка шиной после него тоже', async () => {
    const { api, ctx, calls } = probe();
    const envelope = completed();
    const target = ref('top', 'third');

    expectOk(await api.react(target, envelope));
    expectOk(await api.react(target, envelope));
    expect(calls).toEqual(['third', 'third']);

    // Inbox не занят: пришедшее шиной `handle` исполнит, а повтор отбросит.
    const delivery = { reaction: target, eventId: envelope.eventId };
    expect(await ctx.app.inbox.claim(delivery)).toBe(true);
  });

  it('отказ реакции — Err и запись error, как у handle', async () => {
    const { api, ctx, answers } = probe();
    answers.set('first', CoreErrors.SERVER_INTERNAL.err());

    expectErr(
      await api.react(ref('base', 'first'), completed()),
      'SERVER_INTERNAL',
    );
    expect(ctx.logs.map((l) => [l.level, l.source])).toEqual([
      ['error', 'first'],
    ]);
  });

  it.each([
    ['модуля нет', ref('none', 'first'), completed()],
    ['реакции нет в модуле', ref('base', 'third'), completed()],
    [
      'вид не eventReaction',
      { ...ref('base', 'first'), kind: 'job' as const },
      completed(),
    ],
    [
      'событие не из on',
      ref('base', 'first'),
      { ...completed(), name: TaskEvents.created.name },
    ],
  ])('%s — отказ исключением', async (_case, target, envelope) => {
    const { api, calls } = probe();

    await expect(api.react(target, envelope)).rejects.toThrow(
      `Реакции ${target.module}.${target.name} на событие ${envelope.name} в приложении нет`,
    );
    expect(calls).toEqual([]);
  });
});
