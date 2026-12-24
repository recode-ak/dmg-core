import { describe, expect, it } from 'bun:test';
import {
  ScriptedAgentModel,
  type ScriptedReply,
  testTrace,
  useTempDir,
} from '#core/testing/index';
import {
  type AgentApp,
  agentApp,
  calls,
  MARINA,
  operations,
  questionsIn,
  text,
  toolSet,
} from './agent.test-kit';

const KEY = 'sk-ant-api03 ключ';

const keyed = (over: object = {}) =>
  Object.assign(new Error(`401 ${KEY}`), { name: KEY }, over);

const throws =
  (error: unknown): ScriptedReply =>
  () => {
    throw error;
  };

/** Единственная строка «Агент не ответил»: её `meta`. */
function warned(app: AgentApp) {
  const lines = app.logs.filter((l) => l.message === 'Агент не ответил');
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({ level: 'warn', source: 'ask' });
  return lines[0]?.meta;
}

/** Набор, чей `tools` бросает после сборки. */
function breaking() {
  let asked = 0;
  return toolSet('a', ['list'], {
    tools: () => {
      if (asked++ > 0) throw keyed();
      return [];
    },
  }).set;
}

const gives =
  (reply: unknown): ScriptedReply =>
  () =>
    reply as never;

/** Ответы не по форме порта: цена — своя у ответа, если есть и верна. */
const broken: [string, unknown, number | undefined][] = [
  ['нет ответа', undefined, undefined],
  ['null вместо ответа', null, undefined],
  ['text без текста', { kind: 'text', cost: 3 }, 3],
  ['text — null', { kind: 'text', text: null, cost: 3 }, 3],
  ['text — число', { kind: 'text', text: 5, cost: 3 }, 3],
  ['calls — null', { kind: 'calls', calls: null, cost: 3 }, 3],
  ['вызов — null', { kind: 'calls', calls: [null], cost: 3 }, 3],
  [
    'вызов без id',
    { kind: 'calls', calls: [{ tool: 'list', input: {} }], cost: 3 },
    3,
  ],
  [
    'вызов без tool',
    { kind: 'calls', calls: [{ id: 'c1', input: {} }], cost: 3 },
    3,
  ],
  ['чужой kind', { kind: 'audio', text: 'а', cost: 3 }, 3],
  ['failed без reason', { kind: 'failed', cost: 3 }, 3],
  ['цена null', { kind: 'audio', cost: null }, undefined],
  [
    'геттер бросает',
    {
      get kind() {
        throw new Error(KEY);
      },
      cost: 3,
    },
    undefined,
  ],
];

/** Набор, чей список после сборки меняется на названный. */
function changing(...names: string[]) {
  let asked = 0;
  return toolSet('a', [], {
    tools: () =>
      (asked++ > 0 ? names : ['list']).map((name) => ({
        name,
        description: name,
        input: { type: 'object' },
      })),
  }).set;
}

type Case = {
  readonly replies: readonly ScriptedReply[];
  readonly over?: Parameters<typeof agentApp>[1];
  readonly meta: object;
  readonly cost: number | undefined;
};

const cases: [string, () => Case][] = [
  [
    'модель вернула failed',
    () => ({
      replies: [{ kind: 'failed', reason: 'http_429', cost: 2 }],
      meta: { step: 'model', reason: 'http_429' },
      cost: 2,
    }),
  ],
  [
    'reason с ключом',
    () => ({
      replies: [{ kind: 'failed', reason: KEY }],
      meta: { step: 'model', reason: '[скрыто]' },
      cost: undefined,
    }),
  ],
  [
    'модель бросила после платного обращения',
    () => ({
      replies: [calls('list'), throws(keyed({ status: 401 }))],
      over: { sets: [toolSet('a', ['list']).set] },
      meta: { step: 'model', name: '[скрыто]', code: '401' },
      cost: undefined,
    }),
  ],
  [
    'модель бросила не Error',
    () => ({
      replies: [throws(KEY)],
      meta: { step: 'model' },
      cost: undefined,
    }),
  ],
  [
    'модель бросила null',
    () => ({
      replies: [throws(null)],
      meta: { step: 'model' },
      cost: undefined,
    }),
  ],
  [
    'код ошибки в 30 знаков пишется, имя в 31 скрыто',
    () => ({
      replies: [
        throws(
          Object.assign(new Error(), {
            name: 'n'.repeat(31),
            code: 'a.b-c_'.repeat(5),
          }),
        ),
      ],
      meta: { step: 'model', name: '[скрыто]', code: 'a.b-c_'.repeat(5) },
      cost: undefined,
    }),
  ],
  ...broken.map(([name, reply, cost]): [string, () => Case] => [
    `не по форме: ${name}`,
    () => ({
      replies: [gives(reply)],
      meta:
        name === 'геттер бросает'
          ? { step: 'model', name: 'Error' }
          : { step: 'model' },
      cost,
    }),
  ]),
  [
    'code без прототипа, name — бросающий геттер',
    () => ({
      replies: [
        throws({
          get name() {
            throw new Error(KEY);
          },
          code: Object.create(null),
        }),
      ],
      meta: { step: 'model', name: '[скрыто]', code: '[скрыто]' },
      cost: undefined,
    }),
  ],
  [
    'пустой ответ',
    () => ({
      replies: [text('', 2)],
      meta: { step: 'model' },
      cost: 2,
    }),
  ],
  [
    'ответ из пробелов',
    () => ({ replies: [text(' \n\t ')], meta: { step: 'model' }, cost: 1 }),
  ],
  [
    'calls пуст',
    () => ({ replies: [calls()], meta: { step: 'model' }, cost: 1 }),
  ],
  [
    'восьмое обращение снова с вызовами',
    () => ({
      replies: Array.from({ length: 8 }, () => calls('nope')),
      meta: { step: 'limit' },
      cost: 8,
    }),
  ],
  [
    'asker бросил',
    () => ({
      replies: [],
      over: {
        asker: () => {
          throw keyed({ code: 'E_DB' });
        },
      },
      meta: { step: 'asker', name: '[скрыто]', code: 'E_DB' },
      cost: 0,
    }),
  ],
  [
    'asker назвал несуществующий пояс',
    () => ({
      replies: [],
      over: { asker: async () => ({ timeZone: KEY }) },
      meta: { step: 'asker', name: 'RangeError' },
      cost: 0,
    }),
  ],
  ...(
    [
      ['имя дважды в наборе', () => [changing('a', 'a')], 'занято'],
      [
        'имя занято соседним набором',
        () => [toolSet('b', ['other']).set, changing('other')],
        'занято',
      ],
      ['негодное имя', () => [changing('из списка')], 'негодное'],
      [
        'offer_place из набора',
        () => [changing('offer_place')],
        'зарезервировано',
      ],
    ] as const
  ).map(([name, sets, refusal]): [string, () => Case] => [
    `список набора на вопросе: ${name}`,
    () => ({
      replies: [],
      over: { sets: sets() },
      // Имени инструмента в логе нет: оно может прийти снаружи.
      meta: { step: 'tools', set: 'a', refusal },
      cost: 0,
    }),
  ]),
  [
    'tools бросил',
    () => ({
      replies: [],
      over: { sets: [breaking()] },
      meta: { step: 'tools', name: '[скрыто]' },
      cost: 0,
    }),
  ],
];

describe('ask: неудача', () => {
  const dir = useTempDir('agent-fail-');

  it.each(cases)('%s', async (_, make) => {
    const { replies, over, meta, cost } = make();
    const model = new ScriptedAgentModel(...replies);
    const app = agentApp(dir(), { model, ...over });
    const marina = operations(app);

    expect(await marina.ask('вопрос', false, testTrace('r-fail'))).toEqual({
      outcome: 'failed',
    });

    const [question] = await questionsIn(dir());
    expect(question).toMatchObject({ askedBy: MARINA.uuid, outcome: 'failed' });
    expect((question as { cost?: number }).cost).toBe(cost);
    expect(warned(app)).toMatchObject({ ...meta, correlationId: 'r-fail' });
    expect(Object.keys(warned(app) ?? {}).sort()).toEqual(
      Object.keys({ ...meta, correlationId: '' }).sort(),
    );
    expect(JSON.stringify(app.logs)).not.toContain('sk-ant');
    expect(await app.talks.findById(MARINA.uuid)).toBeUndefined();
  });

  it.each([
    ['нет', undefined],
    ['NaN', Number.NaN],
    ['бесконечна', Number.POSITIVE_INFINITY],
    ['меньше нуля', -1],
    ['null', null as never],
  ])('цена одного обращения %s — у вопроса цены нет', async (_, cost) => {
    const model = new ScriptedAgentModel(calls('list'), {
      kind: 'text',
      text: 'а',
      ...(cost === undefined ? {} : { cost }),
    });
    const { set } = toolSet('a', ['list']);
    const marina = operations(agentApp(dir(), { model, sets: [set] }));
    expect(await marina.ask('?')).toEqual({ outcome: 'answered' });
    expect((await questionsIn(dir()))[0]).not.toHaveProperty('cost');
  });

  it('цена 0 и дробная — сумма; переполнение — цены нет', async () => {
    const model = new ScriptedAgentModel(
      text('а', 0),
      calls('nope'),
      text('б', 0.5),
      { ...calls('nope'), cost: Number.MAX_VALUE } as ScriptedReply,
      text('в', Number.MAX_VALUE),
    );
    const marina = operations(agentApp(dir(), { model }));
    for (const n of ['1', '2', '3']) await marina.ask(n);
    const [zero, sum, huge] = await questionsIn(dir());
    expect(zero).toMatchObject({ cost: 0 });
    expect(sum).toMatchObject({ cost: 1.5 });
    expect(huge).not.toHaveProperty('cost');
  });

  it('без fresh прежний разговор хранится', async () => {
    const model = new ScriptedAgentModel(text('а'), {
      kind: 'failed',
      reason: 'x',
    });
    const app = agentApp(dir(), { model });
    const marina = operations(app);
    await marina.ask('1');
    await marina.ask('2');
    expect(await marina.answer()).toEqual({ answer: { text: 'а' } });
    expect((await app.talks.findById(MARINA.uuid))?.turns).toHaveLength(1);
  });

  it('с fresh прежнее забыто', async () => {
    const model = new ScriptedAgentModel(text('а'), {
      kind: 'failed',
      reason: 'x',
    });
    const app = agentApp(dir(), { model });
    const marina = operations(app);
    await marina.ask('1');
    await marina.ask('2', true);
    expect(await marina.answer()).toEqual({});
    expect((await app.talks.findById(MARINA.uuid))?.turns).toEqual([]);
  });
});
