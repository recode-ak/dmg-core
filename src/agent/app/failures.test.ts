import { describe, expect, it } from 'bun:test';
import {
  ScriptedAgentModel,
  type ScriptedReply,
  testTrace,
} from '#core/testing/index';
import {
  type AgentApp,
  agentApp,
  calls,
  MARINA,
  operations,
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

/** Ответы не по форме порта. */
const broken: [string, unknown][] = [
  ['нет ответа', undefined],
  ['null вместо ответа', null],
  ['text без текста', { kind: 'text' }],
  ['text — null', { kind: 'text', text: null }],
  ['text — число', { kind: 'text', text: 5 }],
  ['calls — null', { kind: 'calls', calls: null }],
  ['вызов — null', { kind: 'calls', calls: [null] }],
  ['вызов без id', { kind: 'calls', calls: [{ tool: 'list', input: {} }] }],
  ['вызов без tool', { kind: 'calls', calls: [{ id: 'c1', input: {} }] }],
  ['чужой kind', { kind: 'audio', text: 'а' }],
  ['failed без reason', { kind: 'failed' }],
  [
    'геттер бросает',
    {
      get kind() {
        throw new Error(KEY);
      },
    },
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
  readonly over?: Parameters<typeof agentApp>[0];
  readonly meta: object;
};

const cases: [string, () => Case][] = [
  [
    'модель вернула failed',
    () => ({
      replies: [{ kind: 'failed', reason: 'http_429' }],
      meta: { step: 'model', reason: 'http_429' },
    }),
  ],
  [
    'reason с ключом',
    () => ({
      replies: [{ kind: 'failed', reason: KEY }],
      meta: { step: 'model', reason: '[скрыто]' },
    }),
  ],
  [
    'модель бросила после вызовов',
    () => ({
      replies: [calls('list'), throws(keyed({ status: 401 }))],
      over: { sets: [toolSet('a', ['list']).set] },
      meta: { step: 'model', name: '[скрыто]', code: '401' },
    }),
  ],
  [
    'модель бросила не Error',
    () => ({
      replies: [throws(KEY)],
      meta: { step: 'model' },
    }),
  ],
  [
    'модель бросила null',
    () => ({
      replies: [throws(null)],
      meta: { step: 'model' },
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
    }),
  ],
  ...broken.map(([name, reply]): [string, () => Case] => [
    `не по форме: ${name}`,
    () => ({
      replies: [gives(reply)],
      meta:
        name === 'геттер бросает'
          ? { step: 'model', name: 'Error' }
          : { step: 'model' },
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
    }),
  ],
  [
    'пустой ответ',
    () => ({
      replies: [text('')],
      meta: { step: 'model' },
    }),
  ],
  [
    'ответ из пробелов',
    () => ({ replies: [text(' \n\t ')], meta: { step: 'model' } }),
  ],
  ['calls пуст', () => ({ replies: [calls()], meta: { step: 'model' } })],
  [
    'восьмое обращение снова с вызовами',
    () => ({
      replies: Array.from({ length: 8 }, () => calls('nope')),
      meta: { step: 'limit' },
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
    }),
  ],
  [
    'asker назвал несуществующий пояс',
    () => ({
      replies: [],
      over: { asker: async () => ({ timeZone: KEY }) },
      meta: { step: 'asker', name: 'RangeError' },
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
    }),
  ]),
  [
    'tools бросил',
    () => ({
      replies: [],
      over: { sets: [breaking()] },
      meta: { step: 'tools', name: '[скрыто]' },
    }),
  ],
];

describe('ask: неудача', () => {
  it.each(cases)('%s', async (_, make) => {
    const { replies, over, meta } = make();
    const model = new ScriptedAgentModel(...replies);
    const app = agentApp({ model, ...over });
    const marina = operations(app);

    expect(await marina.ask('вопрос', false, testTrace('r-fail'))).toEqual({
      outcome: 'failed',
    });

    expect(warned(app)).toMatchObject({ ...meta, correlationId: 'r-fail' });
    expect(Object.keys(warned(app) ?? {}).sort()).toEqual(
      Object.keys({ ...meta, correlationId: '' }).sort(),
    );
    expect(JSON.stringify(app.logs)).not.toContain('sk-ant');
    expect(await app.talks.findById(MARINA.uuid)).toBeUndefined();
  });

  it('без fresh прежний разговор хранится', async () => {
    const model = new ScriptedAgentModel(text('а'), {
      kind: 'failed',
      reason: 'x',
    });
    const app = agentApp({ model });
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
    const app = agentApp({ model });
    const marina = operations(app);
    await marina.ask('1');
    await marina.ask('2', true);
    expect(await marina.answer()).toEqual({});
    expect((await app.talks.findById(MARINA.uuid))?.turns).toEqual([]);
  });
});
