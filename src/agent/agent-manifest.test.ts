import { describe, expect, expectTypeOf, it } from 'bun:test';
import * as v from 'valibot';
import { UseCaseDef } from '../domain/contracts/use-case-def';
import { allowAll } from '../domain/policy/rule';
import { F } from '../kernel/fields/fields';
import {
  CompleteTaskUcDef,
  GetUserUcDef,
  ListAssignedTasksUcDef,
  ListTasksUcDef,
  UsersModuleDef,
} from '../testing/example/index';
import { AgentModuleDef } from './agent.module';
import { AgentManifest, type AnyAgentManifest } from './agent-manifest';
import { AskUcDef } from './talk/uc/ask.uc';
import { EndTalkUcDef } from './talk/uc/end-talk.uc';
import { GetAnswerUcDef } from './talk/uc/get-answer.uc';

const userAr = UsersModuleDef.aggregates[0];

type Spec = Parameters<typeof UseCaseDef.define>[0];

const query = (
  name: string,
  over: {
    readonly callers?: Spec['callers'];
    readonly personal?: boolean;
    readonly output?: v.GenericSchema;
  } = {},
) =>
  UseCaseDef.define({
    name,
    label: name,
    description: 'Чтение для теста.',
    type: 'query',
    aggregate: userAr,
    callers: over.callers ?? ['user'],
    personal: over.personal ?? false,
    policy: allowAll,
    input: v.object({}),
    output: over.output ?? v.object({}),
    errors: [],
  });

const Phone = F.sensitive(F.string('Телефон'));
const reshapedOutput = v.pipe(
  v.object({ phone: Phone }),
  v.transform((row) => ({ contact: row.phone })),
);

const refusal = (name: string, reason: string): string =>
  `AGT-01: операция ${name} — ${reason}`;

describe('AgentManifest.define — что открыто агенту', () => {
  it('чтения, открытые человеку, — приняты в порядке описания', () => {
    const manifest = AgentManifest.define({
      operations: [ListTasksUcDef, ListAssignedTasksUcDef, GetUserUcDef],
    });
    expect(manifest.operations).toEqual([
      ListTasksUcDef,
      ListAssignedTasksUcDef,
      GetUserUcDef,
    ]);
    const any: AnyAgentManifest = manifest;
    expect(any.places).toEqual({});
  });

  it('пустой список допустим', () => {
    expect(AgentManifest.define({ operations: [] }).operations).toEqual([]);
  });

  it('своя операция агента — отказ, «своя», а не «personal»', () => {
    expect(() =>
      AgentManifest.define({ operations: [GetAnswerUcDef] }),
    ).toThrow(new Error(refusal('getAnswer', 'своя операция агента')));
  });

  it.each([AskUcDef, EndTalkUcDef])('своя команда агента %# — «своя»', (uc) => {
    expect(AgentModuleDef.useCases).toContain(uc);
    expect(() =>
      // @ts-expect-error: команду в описание агента не назвать
      AgentManifest.define({ operations: [uc] }),
    ).toThrow(new Error(refusal(uc.name, 'своя операция агента')));
  });

  it('команда — ошибка типов и отказ', () => {
    expect(() =>
      // @ts-expect-error: команду в описание агента не назвать
      AgentManifest.define({ operations: [CompleteTaskUcDef] }),
    ).toThrow(
      new Error(refusal('completeTask', 'команда, а агент только читает')),
    );
  });

  it('personal — отказ', () => {
    const mine = query('mine', { personal: true });
    expect(() => AgentManifest.define({ operations: [mine] })).toThrow(
      new Error(
        refusal('mine', 'только лично (personal), агенту её не открыть'),
      ),
    );
  });

  it('нет user в callers — отказ', () => {
    const system = query('forSystem', { callers: ['system'] });
    expect(() => AgentManifest.define({ operations: [system] })).toThrow(
      new Error(refusal('forSystem', 'закрыта человеку: нет user в callers')),
    );
  });

  it('метка под преобразованием в ответе — отказ', () => {
    const contacts = query('contacts', { output: reshapedOutput });
    expect(() => AgentManifest.define({ operations: [contacts] })).toThrow(
      new Error(
        refusal(
          'contacts',
          'в ответе метка sensitive или secret под преобразованием, скрыть нечем: пометь преобразованное целиком или убери преобразование',
        ),
      ),
    );
  });

  it('secret под преобразованием — тот же отказ', () => {
    const tokens = query('tokens', {
      output: v.pipe(F.secret(F.string('Токен')), v.trim()),
    });
    expect(() => AgentManifest.define({ operations: [tokens] })).toThrow(
      'метка sensitive или secret под преобразованием',
    );
  });

  const OPEN =
    'в ответе открытая схема (looseObject, any, unknown): что в ней, неизвестно, скрыть нечем — опиши поля или пометь её F.sensitive';

  it.each<[string, v.GenericSchema]>([
    ['looseObject', v.looseObject({ id: v.string() })],
    ['any целиком', v.any()],
    ['unknown в поле', v.object({ data: v.unknown() })],
    ['any под optional в списке', v.array(v.optional(v.any()))],
    ['looseObject под pipe', v.pipe(v.looseObject({}), v.readonly())],
    ['остаток objectWithRest', v.objectWithRest({}, v.unknown())],
    ['значение record', v.record(v.string(), v.any())],
    ['ветка union', v.union([v.string(), v.looseObject({})])],
    ['ветка variant', v.variant('k', [v.looseObject({ k: v.literal('a') })])],
    ['элемент кортежа', v.tuple([v.any()])],
    ['looseTuple', v.looseTuple([v.string()])],
    ['custom', v.object({ raw: v.custom<object>(() => true) })],
    ['instance', v.instance(Date)],
  ])('открытая схема в ответе (%s) — отказ', (_, output) => {
    const open = query('open', { output });
    expect(() => AgentManifest.define({ operations: [open] })).toThrow(
      new Error(refusal('open', OPEN)),
    );
  });

  it.each<[string, v.GenericSchema]>([
    ['F.sensitive(any)', v.object({ data: F.sensitive(v.any()) })],
    ['F.secret(looseObject)', F.secret(v.looseObject({}))],
    ['помеченное внутри pipe', v.pipe(F.sensitive(v.unknown()), v.readonly())],
    ['objectWithRest с описанным остатком', v.objectWithRest({}, v.number())],
    ['record с обычным значением', v.record(v.string(), v.number())],
    [
      'strictObject и tupleWithRest',
      v.strictObject({ t: v.tupleWithRest([v.string()], v.number()) }),
    ],
    // Неразбираемый вид под меткой маска скрывает один, а не весь ответ.
    [
      'F.sensitive(lazy) в поле',
      v.object({ a: F.sensitive(v.lazy(() => v.string())) }),
    ],
    ['F.secret(map)', v.optional(F.secret(v.map(v.string(), v.any())))],
  ])('%s — принято', (_, output) => {
    const closed = query('closed', { output });
    expect(AgentManifest.define({ operations: [closed] }).operations).toEqual([
      closed,
    ]);
  });

  it.each<[string, string, v.GenericSchema]>([
    ['lazy', 'весь ответ', v.lazy(() => v.string())],
    ['intersect', 'весь ответ', v.intersect([v.object({}), v.object({})])],
    ['map', 'поле a', v.object({ a: v.map(v.string(), v.string()) })],
    ['set', 'поле a.b', v.object({ a: v.object({ b: v.set(v.string()) }) })],
    [
      'lazy',
      'поле list[].x',
      v.object({
        list: v.array(v.object({ x: v.optional(v.lazy(() => v.string())) })),
      }),
    ],
    [
      'lazy',
      'поле byId.*',
      v.object({
        byId: v.record(
          v.string(),
          v.lazy(() => v.string()),
        ),
      }),
    ],
    [
      'lazy',
      'поле t.1',
      v.object({ t: v.tuple([v.string(), v.lazy(() => v.string())]) }),
    ],
    [
      'lazy',
      'поле rest.*',
      v.object({
        rest: v.objectWithRest(
          {},
          v.lazy(() => v.string()),
        ),
      }),
    ],
    [
      'lazy',
      'поле u.n',
      v.object({
        u: v.union([v.string(), v.object({ n: v.lazy(() => v.string()) })]),
      }),
    ],
    [
      'lazy',
      'поле p',
      v.object({
        p: v.pipe(
          v.lazy(() => v.string()),
          v.readonly(),
        ),
      }),
    ],
    [
      'lazy',
      'поле k.*',
      v.object({
        k: v.record(
          v.lazy(() => v.string()),
          v.string(),
        ),
      }),
    ],
  ])('неразбираемый %s в ответе (%s) — отказ', (type, where, output) => {
    const hidden = query('hidden', { output });
    expect(() => AgentManifest.define({ operations: [hidden] })).toThrow(
      new Error(
        refusal(
          'hidden',
          `в ответе вид ${type} не разбирается (${where}): модель получила бы вместо всего ответа [redacted] — опиши поля или пометь это F.sensitive`,
        ),
      ),
    );
  });

  it('операция названа дважды — отказ', () => {
    expect(() =>
      AgentManifest.define({ operations: [ListTasksUcDef, ListTasksUcDef] }),
    ).toThrow(new Error(refusal('listTasks', 'названа дважды')));
  });

  it('отказ — по первой негодной операции и первой причине таблицы', () => {
    const both = query('both', { personal: true, callers: ['system'] });
    const system = query('later', { callers: ['system'] });
    expect(() =>
      AgentManifest.define({ operations: [ListTasksUcDef, both, system] }),
    ).toThrow(
      new Error(
        refusal('both', 'только лично (personal), агенту её не открыть'),
      ),
    );
  });
});

describe('AgentManifest.define — места приложения', () => {
  const operations = [ListTasksUcDef] as const;

  it('ключи и слова мест; тип хранит ключи', () => {
    const manifest = AgentManifest.define({
      operations,
      places: { tasks: 'Список задач', taskCard09: 'Карточка задачи' },
    });
    expect(manifest.places).toEqual({
      tasks: 'Список задач',
      taskCard09: 'Карточка задачи',
    });
    expectTypeOf<keyof typeof manifest.places>().toEqualTypeOf<
      'tasks' | 'taskCard09'
    >();
    // @ts-expect-error: чужого ключа места нет
    expect(manifest.places.users).toBeUndefined();
  });

  it('описание копируется: дополненное после define проверку не обходит', () => {
    const list = [ListTasksUcDef];
    const places = { tasks: 'Список задач' };
    const manifest = AgentManifest.define({ operations: list, places });
    list.push(ListTasksUcDef);
    Object.assign(places, { 'Не ключ': '' });
    expect(manifest.operations).toEqual([ListTasksUcDef]);
    expect(manifest.places).toEqual({ tasks: 'Список задач' });
  });

  it('без places — пусто и в значении, и в типе', () => {
    const manifest = AgentManifest.define({ operations });
    expect(manifest.places).toEqual({});
    expectTypeOf<keyof typeof manifest.places>().toEqualTypeOf<never>();
  });

  it.each(['Tasks', '1tasks', 'my-tasks', 'мои', ''])(
    'ключ «%s» — отказ',
    (key) => {
      expect(() =>
        AgentManifest.define({ operations, places: { [key]: 'Слова' } }),
      ).toThrow(
        new Error(
          `AgentManifest: ключ места «${key}» — латиница и цифры, первая буква строчная`,
        ),
      );
    },
  );

  it.each(['', '  '])('слова «%s» — отказ', (words) => {
    expect(() =>
      AgentManifest.define({ operations, places: { tasks: words } }),
    ).toThrow(new Error('AgentManifest: место tasks без слов для модели'));
  });
});
