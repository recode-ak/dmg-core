import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { AgentManifest, type AgentOperation } from '#core/agent/agent-manifest';
import { ApiApp } from '#core/app/api-app/api-app';
import { AppDef } from '#core/domain/contracts/app-def';
import { ModuleDef } from '#core/domain/contracts/module-def';
import { UseCaseDef } from '#core/domain/contracts/use-case-def';
import { UserCaller } from '#core/kernel/caller/caller';
import { CoreErrors } from '#core/kernel/errors/core-errors';
import { ErrorDef } from '#core/kernel/errors/error-def';
import { F } from '#core/kernel/fields/fields';
import { err, ok, type Result } from '#core/kernel/result/result';
import type { JsonSchema } from '#core/kernel/schema/json-schema';
import { AgentExampleAppDef } from '#core/testing/example/agent/agent-example.app';
import {
  createUsersModule,
  UserMemoryRepo,
} from '#core/testing/example/backend/users/index';
import {
  GetUserUcDef,
  UsersModuleDef,
} from '#core/testing/example/platform/domain/users/contract';
import type { AppUser } from '#core/testing/example/platform/kernel/app-user';
import { testAppContext, testTrace, testUuid } from '#core/testing/index';
import { OperationTools } from './operation-tools';

const query = <const N extends string>(name: N, input: v.GenericSchema) =>
  UseCaseDef.define({
    ...GetUserUcDef,
    name,
    label: 'Поиск',
    description: 'Ищет по полям.',
    input,
    errors: [],
  });

/** Приложение из одного модуля `probe` с названными чтениями. */
function appOf(...operations: AgentOperation[]) {
  const module = ModuleDef.define({
    name: 'probe',
    label: 'Проба',
    description: 'Модуль для проверки инструментов агента.',
    dependsOn: [],
    aggregates: [],
    useCases: operations,
    reactions: [],
    jobs: [],
  });
  return AppDef.define({
    name: 'probe-app',
    label: 'Проба',
    description: 'Приложение для проверки инструментов агента.',
    modules: [module],
  });
}

const noApi = () => {
  throw new Error('api не нужен');
};

function toolsOf(...operations: AgentOperation[]) {
  return new OperationTools({
    app: appOf(...operations),
    manifest: AgentManifest.define({ operations }),
    api: noApi,
  });
}

describe('OperationTools: инструменты по описанию', () => {
  const find = query(
    'find',
    v.object({
      title: F.sensitive(F.string('Название', { hint: 'как в списке' })),
      hint: F.secret(v.string()),
      inner: v.optional(
        v.object({
          mark: F.service(v.string()),
          title: F.string('Внутреннее', { label: 'Метка' }),
        }),
        { mark: 'm', title: 'по умолчанию' },
      ),
    }),
  );

  test('имя, описание и набор operations, всегда открыт', () => {
    const tools = toolsOf(find);
    expect(tools.name).toBe('operations');
    expect(tools.open()).toBe(true);
    expect(
      tools.tools().map(({ name, description }) => ({ name, description })),
    ).toEqual([{ name: 'probe__find', description: 'Поиск. Ищет по полям.' }]);
  });

  test('порядок — как в описании агента', () => {
    const a = query('a', v.object({}));
    const b = query('b', v.object({}));
    const tools = new OperationTools({
      app: appOf(a, b),
      manifest: AgentManifest.define({ operations: [b, a] }),
      api: noApi,
    });
    expect(tools.tools().map((t) => t.name)).toEqual(['probe__b', 'probe__a']);
  });

  test('схема входа: метки, подсказка, название и $schema ушли, имена полей и default целы', () => {
    const [tool] = toolsOf(find).tools();
    expect(tool?.input).toEqual({
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, description: 'Название' },
        hint: { type: 'string' },
        inner: {
          type: 'object',
          properties: {
            mark: { type: 'string' },
            title: {
              type: 'string',
              minLength: 1,
              description: 'Внутреннее',
            },
          },
          required: ['mark', 'title'],
          default: { mark: 'm', title: 'по умолчанию' },
        },
      },
      required: ['title', 'hint'],
    });
  });

  test('в списках и вложенном — то же; списки остаются списками', () => {
    const item = v.object({ name: F.sensitive(v.string()) });
    const nested = query(
      'nested',
      v.object({
        list: v.array(item),
        either: v.union([item, v.string()]),
      }),
    );
    const [tool] = toolsOf(nested).tools();
    const stripped: JsonSchema = {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    };
    expect(tool?.input.properties).toEqual({
      list: { type: 'array', items: stripped },
      either: { anyOf: [stripped, { type: 'string' }] },
    });
  });

  test('операции нет в приложении — отказ сборки', () => {
    const outside = query('outside', v.object({}));
    expect(
      () =>
        new OperationTools({
          app: appOf(find),
          manifest: AgentManifest.define({ operations: [outside] }),
          api: noApi,
        }),
    ).toThrow(
      new Error('OperationTools: операции outside нет в приложении probe-app'),
    );
  });

  test('вход не переводится — отказ сборки с причиной', () => {
    expect(() => toolsOf(query('dated', v.object({ d: v.date() })))).toThrow(
      new Error(
        'OperationTools: операция dated — вход не переводится в JSON Schema: The "date" schema cannot be converted to JSON Schema.',
      ),
    );
  });

  test.each([
    ['полем', v.object({ since: F.timestamp('начала') })],
    [
      'в глубине',
      v.object({
        filter: v.optional(
          v.object({
            list: v.array(v.nullable(F.sensitive(F.timestamp('начала')))),
          }),
        ),
      }),
    ],
    [
      'в ветке intersect',
      v.object({
        both: v.intersect([
          v.object({}),
          v.object({ at: F.timestamp('начала') }),
        ]),
      }),
    ],
  ])('момент во входе %s — отказ сборки', (_, input) => {
    expect(() => toolsOf(query('since', input))).toThrow(
      new Error(
        'OperationTools: операция since — во входе момент времени, модель его не сосчитает: возьми F.day',
      ),
    );
  });

  test.each([
    ['целиком', v.lazy(() => v.object({}))],
    ['в поле', v.object({ a: v.optional(v.lazy(() => v.string())) })],
    [
      'в ветке intersect',
      v.object({
        a: v.intersect([v.lazy(() => v.object({})), v.object({})]),
      }),
    ],
  ])('lazy во входе %s — отказ сборки: момента в нём не видно', (_, input) => {
    expect(() => toolsOf(query('hidden', input))).toThrow(
      new Error(
        'OperationTools: операция hidden — во входе вид lazy не разбирается: момент времени в нём не виден',
      ),
    );
  });

  test('день и число во входе — не отказ', () => {
    const input = v.object({ from: F.day('начало'), limit: v.number() });
    expect(toolsOf(query('since', input)).tools()).toHaveLength(1);
  });

  test('вход не объект — отказ сборки', () => {
    const variant = query(
      'pick',
      v.variant('k', [v.object({ k: v.literal('a') })]),
    );
    expect(() => toolsOf(variant)).toThrow(
      new Error(
        'OperationTools: операция pick — вход не объект, модель такой инструмент не примет',
      ),
    );
  });
});

const MARINA: AppUser = { uuid: testUuid(1), hasRole: () => false };

/** `users` учебного приложения, где есть только Марина. */
function usersTools() {
  const context = testAppContext();
  const users = new UserMemoryRepo([
    {
      uuid: MARINA.uuid,
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
      version: 0,
    },
  ]);
  const api = new ApiApp<AppUser>(context.app, [
    {
      def: UsersModuleDef,
      create: (deps) => createUsersModule({ ...deps, users }),
    },
  ]);
  return new OperationTools<AppUser>({
    app: AgentExampleAppDef,
    manifest: AgentManifest.define({ operations: [GetUserUcDef] }),
    api: () => api,
  });
}

function call(
  tools: OperationTools<AppUser>,
  input: unknown,
  tool = 'users__getUser',
  timeZone = 'Asia/Almaty',
) {
  return tools.call({
    tool,
    input,
    caller: new UserCaller(MARINA),
    trace: testTrace(),
    timeZone,
    signal: new AbortController().signal,
  });
}

/** Набор из одного чтения, за которым отвечает подделка. */
function answering(output: v.GenericSchema, value: unknown, timeZone?: string) {
  const operation = UseCaseDef.define({
    ...GetUserUcDef,
    name: 'peek',
    input: v.object({}),
    output,
    errors: [],
  });
  const tools = new OperationTools<AppUser>({
    app: appOf(operation),
    manifest: AgentManifest.define({ operations: [operation] }),
    api: () => ({ dispatchByName: async () => ok(value) as never }),
  });
  return call(tools, {}, 'probe__peek', timeZone);
}

describe('OperationTools: вызов', () => {
  test('успех — JSON ответа операции', async () => {
    expect(await call(usersTools(), { userId: MARINA.uuid })).toEqual({
      text: JSON.stringify({ userId: MARINA.uuid, active: true }),
    });
  });

  test('помеченное в ответе — [redacted]', async () => {
    const output = v.object({ title: F.sensitive(v.string()), n: v.number() });
    expect(await answering(output, { title: 'тайна', n: 2 })).toEqual({
      text: '{"title":"[redacted]","n":2}',
    });
  });

  test.each([
    ['помеченная открытая схема', F.sensitive(v.looseObject({}))],
    ['помеченный lazy', F.sensitive(v.lazy(() => v.string()))],
    ['помеченный map', F.secret(v.map(v.string(), v.any()))],
  ])('%s — маска скрывает ответ целиком', async (_, output) => {
    expect(await answering(output, { phone: 'тайна' })).toEqual({
      text: '"[redacted]"',
    });
  });

  test('ответа нет (undefined) — null', async () => {
    expect(
      await answering(v.optional(F.sensitive(v.string())), undefined),
    ).toEqual({ text: 'null' });
  });

  test('момент — словами в поясе вызова, помеченный — [redacted]', async () => {
    const output = v.object({
      lastAt: F.timestamp('последнего занятия'),
      bornAt: F.sensitive(F.timestamp('рождения')),
      day: F.day('день'),
    });
    const at = Date.UTC(2026, 11, 12, 19, 30);
    const value = { lastAt: at, bornAt: at, day: '2026-12-13' };
    const text = (words: string) =>
      JSON.stringify({
        lastAt: words,
        bornAt: '[redacted]',
        day: '2026-12-13',
      });
    expect(await answering(output, value)).toEqual({
      text: text('вс, 13 декабря 2026 г. в 00:30'),
    });
    expect(await answering(output, value, 'Europe/Moscow')).toEqual({
      text: text('сб, 12 декабря 2026 г. в 22:30'),
    });
  });

  test('ветка variant выбирается до маски', async () => {
    const output = v.variant('kind', [
      v.object({
        kind: v.literal('seen'),
        phone: F.sensitive(F.string('Телефон')),
        at: F.timestamp('занятия'),
      }),
    ]);
    const res = await answering(output, {
      kind: 'seen',
      phone: '+7',
      at: Date.UTC(2026, 11, 12, 19, 30),
    });
    expect(res.text).toBe(
      JSON.stringify({
        kind: 'seen',
        phone: '[redacted]',
        at: 'вс, 13 декабря 2026 г. в 00:30',
      }),
    );
  });

  test('отказ операции — её слова', async () => {
    const res = await usersTools().call({
      tool: 'users__getUser',
      input: { userId: testUuid(9) },
      caller: new UserCaller({ ...MARINA, hasRole: () => true }),
      trace: testTrace(),
      timeZone: 'Asia/Almaty',
      signal: new AbortController().signal,
    });
    expect(res).toEqual({ text: 'Пользователь не найден', refused: true });
  });

  test('негодный вход — слова проверки по полям', async () => {
    expect(await call(usersTools(), { userId: 5 })).toEqual({
      text: 'Некорректные данные:\n- userId: Нужен текст',
      refused: true,
    });
  });

  test('вход null — тоже отказ словами', async () => {
    expect(await call(usersTools(), null)).toEqual({
      text: 'Некорректные данные:\n- Нужен объект с полями',
      refused: true,
    });
  });

  test('имя не из набора — инструмента нет', async () => {
    expect(await call(usersTools(), {}, 'todo__listTasks')).toEqual({
      text: 'Такого инструмента нет.',
      refused: true,
    });
  });
});

const Probe = ErrorDef.define('PROBE', {
  FIELDS: {
    kind: 'validation',
    label: 'Негодно',
    description: 'Поля не сошлись.',
    payload: v.object({
      issues: v.array(
        v.object({ path: v.string(), message: F.sensitive(v.string()) }),
      ),
    }),
  },
  DENIED: {
    kind: 'access',
    label: 'Нельзя',
    description: 'Отказано.',
    payload: v.object({ denyMessage: F.sensitive(v.string()) }),
  },
});

/** Набор, чьё чтение отказывает названной ошибкой. */
async function refusing(result: Result<never, unknown>) {
  const operation = UseCaseDef.define({
    ...GetUserUcDef,
    name: 'peek',
    input: v.object({}),
    errors: [Probe.FIELDS, Probe.DENIED],
  });
  const tools = new OperationTools<AppUser>({
    app: appOf(operation),
    manifest: AgentManifest.define({ operations: [operation] }),
    api: () => ({ dispatchByName: async () => result as never }),
  });
  return call(tools, {}, 'probe__peek');
}

describe('OperationTools: личное в ошибке', () => {
  test('помеченное в проблемах полей не уходит модели', async () => {
    const res = await refusing(
      Probe.FIELDS.err({ issues: [{ path: 'phone', message: 'тайна' }] }),
    );
    expect(res).toEqual({
      text: 'Негодно:\n- phone: [redacted]',
      refused: true,
    });
  });

  test('помеченная причина отказа не уходит модели', async () => {
    const res = await refusing(Probe.DENIED.err({ denyMessage: 'тайна' }));
    expect(res).toEqual({ text: '[redacted]', refused: true });
  });

  test('причина отказа ядра — как есть', async () => {
    const res = await refusing(
      CoreErrors.ACCESS_DENIED.err({ rule: 'r', denyMessage: 'Нельзя вам.' }),
    );
    expect(res).toEqual({ text: 'Нельзя вам.', refused: true });
  });

  test('ошибка не из списка операции — без payload, только её название', async () => {
    const res = await refusing(
      err({
        code: 'OTHER_DENIED',
        kind: 'access',
        label: 'Чужой отказ',
        description: 'д',
        payload: { denyMessage: 'тайна' },
      }),
    );
    expect(res).toEqual({ text: 'Чужой отказ', refused: true });
  });
});
