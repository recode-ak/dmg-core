// Запуск из корня dmg-core: bun work/works/2026-12-28-app-contract/probes/01-contract-change.ts < /dev/null
// Что видит старый потребитель при каждой перемене договора сервиса.
// Настоящие: ApiApp сервиса → CommandEndpoint на Bun.serve → HttpCommandTransport →
// ModuleApi → remoteModule → фасад → this.call в UC потребителя. Меняется только Def.
import * as v from 'valibot';
import { ApiApp } from '#core/app/api-app/api-app';
import { ModuleApi } from '#core/app/client/module-api';
import type { AppMode, ModuleDeps } from '#core/app/context';
import { ModuleFromDef } from '#core/app/module/module-from-def';
import { CommandEndpoint } from '#core/app/remote/command-endpoint';
import { HttpCommandTransport } from '#core/app/remote/http-command-transport';
import { remoteModule } from '#core/app/remote/remote-module';
import { UseCaseFromDef } from '#core/app/use-case/use-case-from-def';
import {
  AggregateDef,
  allowAll,
  BaseEntityFields,
  ErrorDef,
  F,
  ModuleDef,
  UseCaseDef,
} from '#core/index';
import { type Identified, UserCaller } from '#core/kernel/caller/caller';
import { ok } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import { testAppContext } from '#core/testing/app-context';

const kind = { kind: 'conflict', label: 'Отказ', description: 'Отказ.' } as const;
const OldErrors = ErrorDef.define('ITEM', { TAKEN: kind });
const NewErrors = ErrorDef.define('ITEM', { TAKEN: kind, FROZEN: kind });
const PayloadErrors = ErrorDef.define('ITEM', {
  TAKEN: { ...kind, payload: v.object({ by: F.string('Кем') }) },
});

type Shape = {
  input: v.GenericSchema;
  output: v.GenericSchema;
  errors?: any;
  callers?: any;
  /** Имя UC у сервиса, если переименован или убран. */
  name?: string;
  type?: 'query' | 'command';
};

/** Договор и внутренний модуль из одной формы. */
function contract(shape: Shape) {
  const errors = shape.errors ?? OldErrors;
  const aggregate = AggregateDef.define({
    name: 'item', label: 'Вещь', description: 'Вещь.',
    state: v.object(BaseEntityFields), events: {}, errors,
  });
  const uc = UseCaseDef.define({
    name: shape.name ?? 'act', label: 'Дело', description: 'Дело.',
    type: shape.type ?? 'command', aggregate, policy: allowAll,
    callers: shape.callers ?? ['user', 'system'],
    input: shape.input, output: shape.output,
    errors: Object.values(errors) as any,
  } as any);
  const parts = {
    name: 'stock', label: 'Склад', description: 'Склад.', dependsOn: [],
    aggregates: [aggregate], useCases: [uc], reactions: [], jobs: [],
  };
  return {
    uc,
    inner: ModuleDef.define(parts as any),
    external: ModuleDef.define({ ...parts, external: true } as any),
  };
}

type Case = {
  title: string;
  old?: Partial<Shape>;
  now: Partial<Shape>;
  /** Что шлёт потребитель. */
  send?: unknown;
  /** Что отвечает реализация сервиса: значение или Err. */
  answer?: () => any;
  mode?: AppMode;
};

const BASE: Shape = {
  input: v.object({ a: F.string('А') }),
  output: v.object({ x: F.string('Икс') }),
};

async function run(c: Case) {
  const before = contract({ ...BASE, ...c.old });
  const after = contract({ ...BASE, ...c.now });
  const got: unknown[] = [];
  let done = 0;

  class ActUc extends UseCaseFromDef<any, ModuleDeps, any, any> {
    constructor(deps: ModuleDeps, module: any) {
      super(after.uc as any, deps, module);
    }
    protected async load() {
      return ok(undefined) as any;
    }
    protected async execute(input: unknown) {
      got.push(input);
      done += 1;
      return c.answer ? c.answer() : (ok({ x: 'икс' }) as any);
    }
  }
  const service = testAppContext({ mode: 'production' });
  const api = new ApiApp<Identified>(service.app, [
    {
      def: after.inner,
      create: (deps) =>
        new ModuleFromDef(
          after.inner,
          { useCases: { [after.uc.name]: ActUc }, reactions: {}, jobs: {} } as never,
          deps,
        ) as never,
    },
  ]);
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: new CommandEndpoint(api, [after.external], service.app.logger).handle,
  });

  // Потребитель: свой UC зовёт чужой через this.call и отдаёт отказ как есть.
  const AskUcDef = UseCaseDef.define({
    name: 'ask', label: 'Спросить', description: 'Спросить.', type: 'command',
    callers: ['user'], aggregate: before.external.aggregates[0] as any,
    policy: allowAll, input: v.object({}), output: v.unknown(),
    errors: Object.values(OldErrors) as any, calls: [before.uc] as any,
  } as any);
  const ShopDef = ModuleDef.define({
    name: 'shop', label: 'Лавка', description: 'Лавка.',
    dependsOn: [before.external], aggregates: [], useCases: [AskUcDef],
    reactions: [], jobs: [],
  } as any);
  let inside: any;
  class AskUc extends UseCaseFromDef<any, ModuleDeps, any, any> {
    constructor(deps: ModuleDeps, module: any) {
      super(AskUcDef as any, deps, module);
    }
    protected async load() {
      return ok(undefined) as any;
    }
    protected async execute(_i: any, _l: any, _u: any, caller: any, trace: any) {
      inside = await (this as any).call(before.uc, c.send ?? { a: 'а' }, caller, trace);
      return inside;
    }
  }
  const app = testAppContext({ mode: c.mode ?? 'production' });
  const consumer = new ApiApp<Identified>(app.app, [
    {
      def: ShopDef,
      create: (deps) =>
        new ModuleFromDef(
          ShopDef,
          { useCases: { ask: AskUc }, reactions: {}, jobs: {} } as never,
          deps,
        ) as never,
    },
    {
      def: before.external,
      create: (deps) =>
        remoteModule(
          before.external,
          new ModuleApi(
            before.external,
            new HttpCommandTransport<Identified>({
              url: `http://127.0.0.1:${server.port}`,
              app: 'shop',
              logger: app.app.logger,
            }),
            app.app.logger,
          ) as never,
          deps,
        ),
    },
  ]);
  try {
    await consumer.dispatchByName(
      'shop', { uc: 'ask', input: {} } as never,
      new UserCaller({ uuid: 'u' }), Trace.fromRequest({ requestId: crypto.randomUUID() }),
    );
  } finally {
    await server.stop(true);
  }
  const answer = inside.ok
    ? `Ok ${JSON.stringify(inside.value)}`
    : `Err ${inside.error.code} ${JSON.stringify(inside.error.payload ?? null)}`;
  console.log(`\n## ${c.title}`);
  console.log(`  this.call: ${answer}`);
  console.log(`  сервис исполнил: ${done}; получил ${JSON.stringify(got[0] ?? null)}`);
  for (const l of app.logs) {
    console.log(`  лог потребителя: ${l.level} «${l.message}» ${JSON.stringify(l.meta ?? null)}`);
  }
  for (const l of service.logs) {
    console.log(`  лог сервиса: ${l.level} «${l.message}»`);
  }
}

const picklist = (...values: [string, ...string[]]) =>
  v.object({ x: F.picklist(values, 'Икс') });

const CASES: Case[] = [
  { title: '0. Договор не менялся', now: {} },
  {
    title: '1. Вход: добавлено необязательное поле',
    now: { input: v.object({ a: F.string('А'), b: v.optional(F.string('Б')) }) },
  },
  {
    title: '2. Вход: добавлено обязательное поле',
    now: { input: v.object({ a: F.string('А'), b: F.string('Б') }) },
  },
  {
    title: '3. Вход: поле убрано, схема v.object (потребитель его шлёт)',
    old: { input: v.object({ a: F.string('А'), b: F.string('Б') }) },
    now: {}, send: { a: 'а', b: 'б' },
  },
  {
    title: '3а. Вход: поле убрано, схема v.strictObject',
    old: { input: v.strictObject({ a: F.string('А'), b: F.string('Б') }) },
    now: { input: v.strictObject({ a: F.string('А') }) }, send: { a: 'а', b: 'б' },
  },
  {
    title: '4. Ответ: поле стало необязательным и не пришло',
    now: { output: v.object({ x: v.optional(F.string('Икс')) }) },
    answer: () => ok({}),
  },
  {
    title: '4а. Ответ: поле стало необязательным, но пришло',
    now: { output: v.object({ x: v.optional(F.string('Икс')) }) },
  },
  {
    title: '4б. Ответ: поле стало nullable, пришёл null',
    now: { output: v.object({ x: v.nullable(F.string('Икс')) }) },
    answer: () => ok({ x: null }),
  },
  {
    title: '4в. Ответ: обязательное поле убрано',
    now: { output: v.object({}) }, answer: () => ok({}),
  },
  {
    title: '4г. Ответ: необязательное поле убрано',
    old: { output: v.object({ x: v.optional(F.string('Икс')) }) },
    now: { output: v.object({}) }, answer: () => ok({}),
  },
  {
    title: '5. Ответ: новое поле, у потребителя v.object',
    now: { output: v.object({ x: F.string('Икс'), y: F.string('Игрек') }) },
    answer: () => ok({ x: 'икс', y: 'игрек' }),
  },
  {
    title: '5а. Ответ: новое поле, у потребителя v.strictObject',
    old: { output: v.strictObject({ x: F.string('Икс') }) },
    now: { output: v.strictObject({ x: F.string('Икс'), y: F.string('Игрек') }) },
    answer: () => ok({ x: 'икс', y: 'игрек' }),
  },
  {
    title: '6. Ответ: новое значение закрытого списка — пришло',
    old: { output: picklist('one') }, now: { output: picklist('one', 'two') },
    answer: () => ok({ x: 'two' }),
  },
  {
    title: '6а. Ответ: новое значение списка есть в схеме, пришло старое',
    old: { output: picklist('one') }, now: { output: picklist('one', 'two') },
    answer: () => ok({ x: 'one' }),
  },
  {
    title: '6б. Ответ: предел строки поднят, пришло длиннее старого',
    old: { output: v.object({ x: v.pipe(v.string(), v.maxLength(3)) }) },
    now: { output: v.object({ x: v.pipe(v.string(), v.maxLength(9)) }) },
    answer: () => ok({ x: 'длинно' }),
  },
  {
    title: '7. Вход: новое значение закрытого списка',
    old: { input: picklist('one') }, now: { input: picklist('one', 'two') },
    send: { x: 'one' },
  },
  {
    title: '7а. Вход: значение закрытого списка убрано, потребитель его шлёт',
    old: { input: picklist('one', 'two') }, now: { input: picklist('one') },
    send: { x: 'two' },
  },
  {
    title: '7б. Обратный порядок: потребитель новее, шлёт новое значение старому сервису',
    old: { input: picklist('one', 'two') }, now: { input: picklist('one') },
    send: { x: 'two' },
  },
  {
    title: '7в. Обратный порядок: потребитель новее, шлёт новое необязательное поле',
    old: { input: v.object({ a: F.string('А'), b: v.optional(F.string('Б')) }) },
    now: {}, send: { a: 'а', b: 'б' },
  },
  {
    title: '8. Новая ошибка в errors, сервис ответил ею',
    now: { errors: NewErrors }, answer: () => NewErrors.FROZEN.err(),
  },
  {
    title: '8а. У прежней ошибки появился payload',
    now: { errors: PayloadErrors }, answer: () => PayloadErrors.TAKEN.err({ by: 'им' }),
  },
  {
    title: '8б. У прежней ошибки payload убран',
    old: { errors: PayloadErrors }, now: {}, answer: () => OldErrors.TAKEN.err(),
  },
  { title: '9. UC убран или переименован', now: { name: 'actNow' } },
  {
    title: "9а. Из callers убран 'system'",
    now: { callers: ['user'] },
  },
];

for (const c of CASES) await run(c);
process.exit(0);
