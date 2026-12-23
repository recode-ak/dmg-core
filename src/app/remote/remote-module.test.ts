import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import { allowAll, F, ModuleDef, UseCaseDef } from '#core/index';
import {
  type Caller,
  DelegateCaller,
  GuestCaller,
  type Identified,
  SystemCaller,
  UserCaller,
} from '#core/kernel/caller/caller';
import { ok, type Result } from '#core/kernel/result/result';
import { Trace } from '#core/kernel/trace/trace';
import { testAppContext } from '#core/testing/app-context';
import { ApiApp } from '../api-app/api-app';
import type { ModuleDeps } from '../context';
import { ModuleFacades } from '../facade/module-facades';
import { ModuleFromDef } from '../module/module-from-def';
import { UseCaseFromDef } from '../use-case/use-case-from-def';
import {
  NoteArDef,
  NotebookModuleDef,
  NotebookRemoteDef,
  NoteErrors,
  ReadNoteUcDef,
  Seen,
  WriteNoteUcDef,
} from './notebook.test-kit';
import { type ModuleClient, remoteModule } from './remote-module';

const trace = Trace.fromRequest({ requestId: 'r' });
const user = new UserCaller({ uuid: 'u' });
const from = { kind: 'useCase', module: 'diary', name: 'peek' } as const;
const SEEN = { text: 'a', caller: null, trace: null, calls: 1 };
const read = ReadNoteUcDef.command({ text: 'a' });

type Sent = { command: unknown; caller: Caller };

/** Клиент-заглушка: запоминает вызовы, отвечает `answer`. */
function stub(answer: () => Promise<unknown> = async () => ok(SEEN)) {
  const sent: Sent[] = [];
  const client = {
    dispatch: (command: unknown, caller: Caller) => {
      sent.push({ command, caller });
      return answer();
    },
  } as unknown as ModuleClient<typeof NotebookRemoteDef, Identified>;
  return { client, sent };
}

function module(answer?: () => Promise<unknown>) {
  const { app, logs } = testAppContext();
  const { client, sent } = stub(answer);
  const remote = remoteModule(NotebookRemoteDef, client, {
    app,
    facades: new ModuleFacades(),
  });
  return { remote, sent, logs };
}

describe('remoteModule: сборка', () => {
  test.each<[string, unknown]>([
    ['не external', NotebookModuleDef],
    [
      'external с ER',
      { ...NotebookRemoteDef, external: true, reactions: [{}] },
    ],
    ['external с Job', { ...NotebookRemoteDef, external: true, jobs: [{}] }],
  ])('%s — бросает', (_name, def) => {
    const { app } = testAppContext();

    expect(() =>
      remoteModule(def as typeof NotebookRemoteDef, stub().client, {
        app,
        facades: new ModuleFacades(),
      }),
    ).toThrow(
      'remoteModule: модуль notebook — не внешний контракт: нужен external: true без ER и Job',
    );
  });
});

describe('remoteModule: вызов', () => {
  test('Ok: лишний ключ срезан, клиенту — исходный вход', async () => {
    const { remote, sent } = module(async () => ok({ ...SEEN, extra: 1 }));
    const command = { uc: 'readNote', input: { text: 'a', junk: true } };

    const res = await remote.dispatch(command as never, user, trace);

    expect(res).toStrictEqual(ok(SEEN) as never);
    expect(sent).toEqual([{ command, caller: user }]);
  });

  test.each<[string, unknown, Caller, string]>([
    [
      'вид не из callers',
      WriteNoteUcDef.command({ text: 'a' }),
      new GuestCaller(),
      'UNAUTHORIZED',
    ],
    [
      'заместитель readOnly на команде',
      WriteNoteUcDef.command({ text: 'a' }),
      new DelegateCaller({ uuid: 'p' }, { uuid: 'a' }, 'd', true),
      'UNAUTHORIZED',
    ],
    [
      'неверный вход',
      { uc: 'readNote', input: { text: 1 } },
      user,
      'INPUT_VALIDATION',
    ],
  ])('%s — отказ без сети', async (_name, command, caller, code) => {
    const { remote, sent } = module();

    const res = await remote.dispatch(command as never, caller, trace);

    expect(res).toMatchObject({ ok: false, error: { code } });
    expect(sent).toEqual([]);
  });

  test('Err клиента — как есть', async () => {
    const refusal = NoteErrors.NOT_FOUND.err();
    const { remote, logs } = module(async () => refusal);

    const res = await remote.dispatch(read, user, trace);

    expect(res).toBe(refusal);
    expect(logs).toEqual([]);
  });

  test('клиент бросил — SERVER_INTERNAL и error', async () => {
    const { remote, logs } = module(async () => {
      throw new Error('обёртка сломана');
    });

    const res = await remote.dispatch(read, user, trace);

    expect(res).toMatchObject({ error: { code: 'SERVER_INTERNAL' } });
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: 'error',
        source: 'notebook.readNote',
        message: 'Непредвиденный сбой клиента',
        meta: expect.objectContaining({ message: 'обёртка сломана' }),
      }),
    );
  });

  test('ответ не по схеме — SERVER_INTERNAL; в логе текст для разработчика, значения закрытого поля нет', async () => {
    const WhoUcDef = UseCaseDef.define({
      name: 'who',
      label: 'Кто',
      description: 'Телефон.',
      type: 'query',
      callers: ['guest'],
      aggregate: NoteArDef,
      policy: allowAll,
      input: v.object({}),
      output: v.object({
        phone: F.sensitive(
          v.pipe(v.string(), v.regex(/^\+7/), v.description('Телефон')),
        ),
        count: F.int('Число'),
      }),
      errors: [],
    });
    const PhonesDef = ModuleDef.define({
      name: 'phones',
      label: 'Телефоны',
      description: 'Внешний модуль.',
      dependsOn: [],
      aggregates: [],
      useCases: [WhoUcDef],
      reactions: [],
      jobs: [],
      external: true,
    });
    const { app, logs } = testAppContext();
    const remote = remoteModule<typeof PhonesDef, Identified>(
      PhonesDef,
      {
        dispatch: async () => ok({ phone: '87011234567', count: 'zq' }),
      } as unknown as ModuleClient<typeof PhonesDef, Identified>,
      { app, facades: new ModuleFacades() },
    );

    const res = await remote.dispatch(
      WhoUcDef.command({}) as never,
      new GuestCaller(),
      trace,
    );

    expect(res).toMatchObject({ error: { code: 'SERVER_INTERNAL' } });
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: 'error',
        source: 'phones.who',
        message: 'Ответ сервиса не по договору',
        meta: {
          issues: [
            { path: 'phone', message: 'Значение не подходит' },
            {
              path: 'count',
              message: 'Invalid type: Expected number but received "zq"',
            },
          ],
        },
      }),
    );
    expect(JSON.stringify(logs)).not.toContain('87011234567');
  });
});

const PeekUcDef = UseCaseDef.define({
  name: 'peek',
  label: 'Заглянуть',
  description: 'Читает чужую заметку.',
  type: 'query',
  callers: ['user'],
  aggregate: NoteArDef,
  policy: allowAll,
  input: v.object({}),
  output: Seen,
  errors: [NoteErrors.NOT_FOUND],
  calls: [ReadNoteUcDef],
});

const DiaryModuleDef = ModuleDef.define({
  name: 'diary',
  label: 'Дневник',
  description: 'Свой модуль.',
  dependsOn: [NotebookRemoteDef],
  aggregates: [],
  useCases: [PeekUcDef],
  reactions: [],
  jobs: [],
});

class PeekUc extends UseCaseFromDef<
  typeof PeekUcDef,
  ModuleDeps,
  undefined,
  Identified
> {
  constructor(deps: ModuleDeps, owner: typeof DiaryModuleDef) {
    super(PeekUcDef, deps, owner);
  }

  protected async load() {
    return ok(undefined);
  }

  protected execute(
    _input: unknown,
    _loaded: undefined,
    _uow: unknown,
    caller: Caller,
    t: Trace,
  ): Promise<Result<v.InferOutput<typeof Seen>, never>> {
    return this.call(ReadNoteUcDef, { text: 'a' }, caller, t) as never;
  }
}

test('операция другого модуля зовёт внешний фасадом: клиенту — system с person', async () => {
  const { app } = testAppContext();
  const { client, sent } = stub();
  const api = new ApiApp<Identified>(app, [
    {
      def: DiaryModuleDef,
      create: (deps) =>
        new ModuleFromDef<typeof DiaryModuleDef, ModuleDeps, Identified>(
          DiaryModuleDef,
          { useCases: { peek: PeekUc }, reactions: {}, jobs: {} },
          deps,
        ),
    },
    {
      def: NotebookRemoteDef,
      create: (deps) => remoteModule(NotebookRemoteDef, client, deps),
    },
  ]);

  const res = await api.dispatch(
    DiaryModuleDef,
    PeekUcDef.command({}),
    user,
    trace,
  );

  expect(res).toEqual(ok(SEEN));
  expect(sent).toHaveLength(1);
  const [call] = sent;
  expect(call?.caller).toBeInstanceOf(SystemCaller);
  expect(call?.caller.toJSON()).toEqual({
    kind: 'system',
    from,
    person: { kind: 'user', user: { uuid: 'u' } },
  });
});
