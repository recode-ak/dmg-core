import { describe, expect, it } from 'bun:test';
import { ScriptedAgentModel, useTempDir } from '#core/testing/index';
import { agentApp, calls, OLEG, operations, text } from './agent.test-kit';
import type { AgentReply } from './agent-model';
import type { ToolResult, ToolSet } from './tool-set';

/** Вызовы с входом: `[имя, вход]`. */
const asked = (...list: [string, unknown][]): AgentReply => ({
  kind: 'calls',
  cost: 1,
  calls: list.map(([tool, input], i) => ({ id: `c${i + 1}`, tool, input })),
});

const more = (result: unknown, part: unknown): [string, unknown] => [
  'read_more',
  { result, part },
];

/** Набор, чей инструмент `get` отвечает тем, что даёт `answer`. */
function source(
  answer: (input: unknown) => ToolResult | Promise<ToolResult>,
  over: Partial<ToolSet> = {},
) {
  const seen: unknown[] = [];
  const set: ToolSet = {
    name: 'source',
    open: () => true,
    tools: () => [
      { name: 'get', description: 'Дать', input: { type: 'object' } },
    ],
    call: async ({ input }) => {
      seen.push(input);
      return answer(input);
    },
    ...over,
  };
  return { set, seen };
}

/** Набор, что отвечает одним и тем же текстом. */
const constant = (value: string) => source(() => ({ text: value }));

/** Текст из строк по 100 знаков с номерами: части различимы. */
const lines = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    `${String(i).padStart(4, '0')} `.padEnd(99, 'x').concat('\n'),
  ).join('');

/** Ответы инструментов, что модель получила к обращению `at`. */
function results(model: ScriptedAgentModel, at = 1) {
  const last = model.requests[at]?.messages.at(-1);
  if (last?.role !== 'tools') throw new Error('нет ответов инструментов');
  return last.results;
}

const textOf = (model: ScriptedAgentModel, at = 1, i = 0) =>
  results(model, at)[i]?.text ?? '';

/** Часть без пометки. */
const body = (value: string) => value.slice(0, value.lastIndexOf('\n\n['));

const FIRST = (count: number, name = 'r1') =>
  `\n\n[Часть 1 из ${count} ответа ${name}. Дальше — read_more, part от 2 до ${count}. Пока не прочитано всё, не считай и не говори за весь ответ.]`;

const EXHAUSTED =
  'Больше данных на этот вопрос нет: ответь по тому, что есть, и скажи, чего не хватило.';

describe('обмен: части длинного ответа', () => {
  const dir = useTempDir('agent-parts-');

  async function talk(set: ToolSet, ...replies: AgentReply[]) {
    const model = new ScriptedAgentModel(...replies, text('ok'));
    await operations(agentApp(dir(), { model, sets: [set] })).ask('?');
    return model;
  }

  /** Первый ответ на `value` целиком. */
  const got = async (value: string) =>
    textOf(await talk(constant(value).set, asked(['get', {}])));

  it('8000 знаков — целиком', async () => {
    const value = 'я'.repeat(8000);
    expect(await got(value)).toBe(value);
  });

  it('8001 — две части, первая с пометкой', async () => {
    expect(await got('я'.repeat(8001))).toBe(`${'я'.repeat(8000)}${FIRST(2)}`);
  });

  it('16 000 знаков без переводов строки — ровно две части', async () => {
    expect(await got('я'.repeat(16000))).toEndWith(FIRST(2));
  });

  it('read_more — после наборов, перед offer_place', async () => {
    const model = await talk(constant('ок').set);
    expect(model.requests[0]?.tools.map((t) => t.name)).toEqual([
      'get',
      'read_more',
      'offer_place',
    ]);
    expect(model.requests[0]?.tools[1]).toEqual({
      name: 'read_more',
      description:
        'Дочитать длинный ответ инструмента. Имя ответа и число частей — в пометке под первой частью.',
      input: {
        type: 'object',
        properties: {
          result: { type: 'string' },
          part: { type: 'integer' },
        },
        required: ['result', 'part'],
      },
    });
  });

  it.each([
    ['перевод строки в последней тысяче', 7000, 7001],
    ['самый дальний годный', 7999, 8000],
    ['раньше последней тысячи — не в счёт', 6999, 8000],
  ])('граница: %s', async (_, newline, size) => {
    const value = `${'я'.repeat(newline)}\n${'ю'.repeat(9000 - newline)}`;
    expect(body(await got(value))).toBe(value.slice(0, size));
  });

  it('из двух переводов строки берётся последний', async () => {
    const value = `${'a'.repeat(7100)}\n${'b'.repeat(400)}\n${'c'.repeat(2000)}`;
    expect(body(await got(value))).toBe(value.slice(0, 7502));
  });

  it('суррогатную пару не рвёт', async () => {
    const value = `${'я'.repeat(7999)}😀${'я'.repeat(100)}`;
    expect(body(await got(value))).toBe('я'.repeat(7999));
  });

  it('пара целиком внутри части не режется раньше', async () => {
    const value = `${'я'.repeat(7998)}😀${'я'.repeat(100)}`;
    expect(body(await got(value))).toBe(`${'я'.repeat(7998)}😀`);
  });

  it('склейка частей равна ответу; пометка дальше первой — короткая', async () => {
    const value = lines(200);
    const model = await talk(
      constant(value).set,
      asked(['get', {}]),
      asked(more('r1', 2), more('r1', 3), more('r1', 1)),
    );
    const first = textOf(model);
    const [second, third, again] = results(model, 2).map((r) => r.text);
    expect(first).toEndWith(FIRST(3));
    expect(second).toEndWith('\n\n[Часть 2 из 3 ответа r1.]');
    expect(third).toEndWith('\n\n[Часть 3 из 3 ответа r1.]');
    expect(again).toBe(first);
    expect(body(first) + body(second ?? '') + body(third ?? '')).toBe(value);
  });

  it('имена — по порядку вызовов, а не готовности; короткий имени не берёт', async () => {
    const slow = Promise.withResolvers<void>();
    const { set } = source(async (input) => {
      const { id } = input as { id: string };
      if (id === 'a') await slow.promise;
      if (id === 'b') slow.resolve();
      return { text: id === 'short' ? 'мало' : id.repeat(9000) };
    });
    const model = await talk(
      set,
      asked(
        ['get', { id: 'short' }],
        ['get', { id: 'a' }],
        ['get', { id: 'b' }],
      ),
      asked(more('r1', 2), more('r2', 2)),
    );
    expect(textOf(model, 1, 0)).toBe('мало');
    expect(textOf(model, 1, 1)).toEndWith(FIRST(2, 'r1'));
    expect(textOf(model, 1, 2)).toEndWith(FIRST(2, 'r2'));
    expect(textOf(model, 2, 0)).toStartWith('a');
    expect(textOf(model, 2, 1)).toStartWith('b');
  });

  it.each<[string, unknown, unknown]>([
    ['нет такого ответа', 'r2', 2],
    ['имя не строка', 1, 2],
    ['имя из прототипа', 'toString', 2],
  ])('отказ: %s', async (_, result, part) => {
    const model = await talk(
      constant(lines(200)).set,
      asked(['get', {}]),
      asked(more(result, part)),
    );
    expect(results(model, 2)).toEqual([
      {
        id: 'c1',
        text: 'Такого ответа нет: вызови инструмент заново.',
        refused: true,
      },
    ]);
  });

  it.each([null, undefined, 'r1'])('отказ: вход %p', async (input) => {
    const model = await talk(
      constant(lines(200)).set,
      asked(['get', {}]),
      asked(['read_more', input]),
    );
    expect(textOf(model, 2)).toBe(
      'Такого ответа нет: вызови инструмент заново.',
    );
  });

  it.each([0, 1.5, 4, -1, '2', undefined])('отказ: части %p нет', async (n) => {
    const model = await talk(
      constant(lines(200)).set,
      asked(['get', {}]),
      asked(more('r1', n)),
    );
    expect(results(model, 2)).toEqual([
      { id: 'c1', text: 'У ответа r1 частей: 3.', refused: true },
    ]);
  });

  it('r1 живёт до конца вопроса', async () => {
    const model = new ScriptedAgentModel(
      asked(['get', {}]),
      text('раз'),
      asked(more('r1', 2)),
      text('два'),
    );
    const marina = operations(
      agentApp(dir(), { model, sets: [constant(lines(200)).set] }),
    );
    await marina.ask('?');
    await marina.ask('?');
    expect(textOf(model, 3)).toBe(
      'Такого ответа нет: вызови инструмент заново.',
    );
  });

  it('длинный отказ остаётся отказом и в следующих частях', async () => {
    const { set } = source(() => ({ text: lines(100), refused: true }));
    const model = await talk(set, asked(['get', {}]), asked(more('r1', 2)));
    expect(results(model, 1)[0]?.refused).toBe(true);
    expect(results(model, 2)[0]?.refused).toBe(true);
  });

  /** Ответ заданной длины: `{ size }`. */
  const sized = () =>
    source((input) => ({
      text: 'x'.repeat((input as { size: number }).size),
    }));
  const get = (size: number): [string, unknown] => ['get', { size }];
  const round = (...sizes: number[]) => asked(...sizes.map(get));
  const EIGHT = Array<number>(8).fill(8000);
  const SIX = Array<number>(6).fill(8000);

  it('отдано 120 000 знаков — следующий вызов не исполняется', async () => {
    const { set, seen } = sized();
    const model = await talk(
      set,
      round(...EIGHT),
      round(...SIX, 8000),
      asked(get(1), more('r1', 1), ['nope', {}]),
    );
    expect(seen).toHaveLength(15);
    expect(results(model, 3)).toEqual(
      ['c1', 'c2', 'c3'].map((id) => ({
        id,
        text: EXHAUSTED,
        refused: true as const,
      })),
    );
  });

  it('119 999 — ещё исполняется; кнопка в счёт не идёт и работает дальше', async () => {
    const { set, seen } = sized();
    const model = await talk(
      set,
      round(...EIGHT),
      round(...SIX, 7999),
      asked(['offer_place', { place: 'tasks' }]),
      round(1),
      asked(get(1), ['offer_place', { place: 'tasks' }]),
    );
    expect(seen).toHaveLength(16);
    expect(textOf(model, 4)).toBe('x');
    expect(results(model, 5).map((r) => r.text)).toEqual([
      EXHAUSTED,
      'Кнопка появится под ответом.',
    ]);
  });

  it('в счёт идут и дочитанные части; новый вопрос — с нуля', async () => {
    const { set, seen } = sized();
    const reread = asked(...Array<[string, unknown]>(8).fill(more('r1', 1)));
    const model = new ScriptedAgentModel(
      round(8001),
      reread,
      reread,
      round(1),
      text('раз'),
      round(1),
      text('два'),
    );
    const marina = operations(agentApp(dir(), { model, sets: [set] }));
    await marina.ask('?');
    await marina.ask('?');
    expect(textOf(model, 4)).toBe(EXHAUSTED);
    expect(textOf(model, 6)).toBe('x');
    expect(seen).toHaveLength(2);
  });

  it('за предел ответы не раздаются, хотя вызовы уже исполнены', async () => {
    const { set, seen } = sized();
    const model = await talk(set, round(...EIGHT), round(...EIGHT));
    const given = results(model, 2);

    expect(seen).toHaveLength(16);
    expect(given.slice(0, 7).map((r) => r.text.length)).toEqual(
      Array<number>(7).fill(8000),
    );
    expect(given[7]).toEqual({ id: 'c8', text: EXHAUSTED, refused: true });
  });

  it('дочитанные части за предел не раздаются', async () => {
    const reread = asked(...Array<[string, unknown]>(8).fill(more('r1', 1)));
    const model = await talk(sized().set, round(8001), reread, reread);
    const given = results(model, 3).map((r) => r.text);
    const total = [1, 2, 3]
      .flatMap((at) => results(model, at))
      .filter((r) => r.text !== EXHAUSTED)
      .reduce((sum, r) => sum + r.text.length, 0);

    expect(given.at(-1)).toBe(EXHAUSTED);
    expect(total).toBeLessThan(129_000);
  });

  it.each<[string, unknown]>([
    ['пустой объект', {}],
    ['text не строка', { text: 5 }],
    ['строка вместо ответа', 'ок'],
    ['ничего', undefined],
  ])(
    'ответ набора без текста: %s — «Инструмент не ответил»',
    async (_, out) => {
      const { set } = source(() => out as ToolResult);
      const model = new ScriptedAgentModel(asked(['get', {}]), text('ok'));
      const app = agentApp(dir(), { model, sets: [set] });

      expect(await operations(app).ask('?')).toEqual({ outcome: 'answered' });
      expect(results(model)).toEqual([
        { id: 'c1', text: 'Инструмент не ответил.', refused: true },
      ]);
      expect(app.logs.filter((l) => l.level === 'error')).toEqual([
        expect.objectContaining({
          message: 'Набор инструментов не сработал',
          meta: expect.objectContaining({ set: 'source', step: 'call' }),
        }),
      ]);
    },
  );

  it.each<[unknown, boolean]>([
    [true, true],
    [false, false],
    [{ ok: false }, false],
    [{}, false],
    ['false', false],
    ['true', false],
    [1, false],
  ])('open ответил %p — набор открыт: %p', async (said, opened) => {
    const { set } = source(() => ({ text: '' }), {
      open: () => said as boolean,
    });
    const model = await talk(set);
    expect(model.requests[0]?.tools.some((t) => t.name === 'get')).toBe(opened);
  });

  it('read_more у набора — отказ сборки', () => {
    const { set } = source(() => ({ text: '' }), {
      tools: () => [
        { name: 'read_more', description: '-', input: { type: 'object' } },
      ],
    });
    expect(() => agentApp(dir(), { sets: [set] })).toThrow(
      new Error('createAgentModule: имя инструмента read_more занято'),
    );
  });

  it.each([
    ['все наборы закрыты', { open: () => false }],
    ['у открытого нет инструментов', { tools: () => [] }],
  ])('%s — read_more нет и по имени', async (_, over) => {
    const { set } = source(() => ({ text: '' }), over);
    const model = new ScriptedAgentModel(calls('read_more'), text('ok'));
    await operations(agentApp(dir(), { model, sets: [set] }), OLEG).ask('?');
    expect(model.requests[0]?.tools.map((t) => t.name)).toEqual([
      'offer_place',
    ]);
    expect(textOf(model)).toBe('Такого инструмента нет.');
  });
});
