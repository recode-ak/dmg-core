import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { AgentRequest } from '#core/agent/app/index';
import { ClaudeModel, type ClaudeUsage } from './agent-example.claude-model';

// API модели здесь нет: всё отвечает поддельный сервер на localhost.

const KEY = 'sk-test-7Q';

type Seen = { url: string; method: string; headers: Headers; body: unknown };
const seen: Seen[] = [];
let answer: (n: number) => Response | Promise<Response>;

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    seen.push({
      url: new URL(req.url).pathname,
      method: req.method,
      headers: req.headers,
      body: await req.json(),
    });
    return answer(seen.length);
  },
});
const BASE = `http://localhost:${server.port}`;
afterAll(() => server.stop(true));
beforeEach(() => {
  seen.length = 0;
});

const USAGE = {
  input_tokens: 1000,
  cache_creation_input_tokens: 2000,
  cache_read_input_tokens: 3000,
  output_tokens: 400,
};
/** `USAGE` по ценам Haiku: 100 + 250 + 30 + 200 миллионных. */
const COST = 0.00058;

const reply = (
  content: unknown,
  stop_reason = 'end_turn',
  usage: unknown = USAGE,
) => Response.json({ content, stop_reason, usage });
const said = (text: string) => reply([{ type: 'text', text }]);
const status = (code: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { message: KEY } }), {
    status: code,
    headers,
  });

const REQUEST: AgentRequest = {
  system: 'Ты помощник.',
  messages: [{ role: 'user', text: 'Что у меня?' }],
  tools: [
    { name: 'a', description: 'Первый', input: { type: 'object' } },
    {
      name: 'b',
      description: 'Второй',
      input: { type: 'object', properties: { x: { type: 'string' } } },
    },
  ],
};

const model = (
  over: { model?: string; onUsage?: (u: ClaudeUsage) => void } = {},
) =>
  new ClaudeModel({
    apiKey: KEY,
    model: 'claude-haiku-5-5',
    baseUrl: BASE,
    ...over,
  });
const ask = (request = REQUEST, signal = AbortSignal.timeout(10_000)) =>
  model().reply(request, signal);

describe('ClaudeModel: запрос', () => {
  test('адрес, заголовки и тело целиком', async () => {
    answer = () => said('Ок');
    await ask();
    const [request] = seen;
    expect(request?.url).toBe('/v1/messages');
    expect(request?.method).toBe('POST');
    expect(request?.headers.get('authorization')).toBe(`Bearer ${KEY}`);
    expect(request?.headers.get('anthropic-version')).toBe('2026-10-21');
    expect(request?.headers.get('content-type')).toBe('application/json');
    expect(request?.headers.has('x-api-key')).toBe(false);
    expect(request?.body).toEqual({
      model: 'claude-haiku-5-5',
      max_tokens: 4000,
      output_config: { effort: 'medium' },
      cache_control: { type: 'ephemeral' },
      system: 'Ты помощник.',
      tools: [
        { name: 'a', description: 'Первый', input_schema: { type: 'object' } },
        {
          name: 'b',
          description: 'Второй',
          input_schema: {
            type: 'object',
            properties: { x: { type: 'string' } },
          },
          cache_control: { type: 'ephemeral' },
        },
      ],
      messages: [{ role: 'user', content: 'Что у меня?' }],
    });
  });

  test('инструментов нет — поля tools нет', async () => {
    answer = () => said('Ок');
    await ask({ ...REQUEST, tools: [] });
    expect(seen[0]?.body).not.toHaveProperty('tools');
  });

  test('история, carry без изменений, все results — одним user', async () => {
    answer = () => said('Ок');
    const carry = [
      { type: 'thinking', thinking: '', signature: 'подпись' },
      { type: 'text', text: '' },
      { type: 'tool_use', id: 't1', name: 'a', input: {} },
      { type: 'tool_use', id: 't2', name: 'b', input: { x: '1' } },
    ];
    await ask({
      ...REQUEST,
      messages: [
        { role: 'user', text: 'Раньше' },
        { role: 'agent', text: 'Было' },
        { role: 'user', text: 'Теперь' },
        {
          role: 'agent',
          calls: [{ id: 't1', tool: 'a', input: {} }],
          carry,
        },
        {
          role: 'tools',
          results: [
            { id: 't1', text: 'данные' },
            { id: 't2', text: 'нельзя', refused: true },
          ],
        },
      ],
    });
    expect(seen[0]?.body).toHaveProperty('messages', [
      { role: 'user', content: 'Раньше' },
      { role: 'assistant', content: 'Было' },
      { role: 'user', content: 'Теперь' },
      { role: 'assistant', content: carry },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't1', content: 'данные' },
          {
            type: 'tool_result',
            tool_use_id: 't2',
            content: 'нельзя',
            is_error: true,
          },
        ],
      },
    ]);
  });

  test('без baseUrl — адрес поставщика', async () => {
    // Сигнал уже прерван: даже без подмены запрос не ушёл бы.
    const spy = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('нет'));
    try {
      const real = new ClaudeModel({ apiKey: KEY, model: 'claude-haiku-5-5' });
      await real.reply(REQUEST, AbortSignal.abort());
      expect(spy.mock.calls[0]?.[0]).toBe(
        'https://api.anthropic.com/v1/messages',
      );
    } finally {
      spy.mockRestore();
    }
  });

  test('косая черта в конце baseUrl не удваивается', async () => {
    answer = () => said('Ок');
    const slashed = new ClaudeModel({
      apiKey: KEY,
      model: 'claude-haiku-5-5',
      baseUrl: `${BASE}/proxy/`,
    });
    await slashed.reply(REQUEST, AbortSignal.timeout(10_000));
    expect(seen[0]?.url).toBe('/proxy/v1/messages');
  });
});

describe('ClaudeModel: ответ', () => {
  test('end_turn — склейка блоков text', async () => {
    answer = () =>
      reply([
        { type: 'thinking', thinking: '', signature: 's' },
        { type: 'text', text: 'Две ' },
        { type: 'text', text: 'задачи.' },
      ]);
    expect(await ask()).toEqual({
      kind: 'text',
      text: 'Две задачи.',
      cost: COST,
    });
  });

  test('tool_use — два вызова и carry как пришёл', async () => {
    const content = [
      { type: 'redacted_thinking', data: 'zz' },
      { type: 'text', text: '' },
      { type: 'tool_use', id: 't1', name: 'a', input: { n: 1 } },
      { type: 'tool_use', id: 't2', name: 'b', input: {} },
    ];
    answer = () => reply(content, 'tool_use');
    expect(await ask()).toStrictEqual({
      kind: 'calls',
      calls: [
        { id: 't1', tool: 'a', input: { n: 1 } },
        { id: 't2', tool: 'b', input: {} },
      ],
      carry: content,
      cost: COST,
    });
  });

  test.each([
    'max_tokens',
    'refusal',
    'pause_turn',
    'stop_sequence',
    'model_context_window_exceeded',
  ])('%s — неудача с кодом и ценой, вызовы не отдаются', async (stop) => {
    answer = () =>
      reply(
        [
          { type: 'text', text: 'обрез' },
          { type: 'tool_use', id: 't1', name: 'a', input: {} },
        ],
        stop,
      );
    expect(await ask()).toStrictEqual({
      kind: 'failed',
      reason: stop,
      cost: COST,
    });
  });

  test.each([400, 401, 404, 409, 499])(
    'HTTP %d — http_<код>, цена 0, без повтора',
    async (code) => {
      answer = () => status(code, { 'retry-after': '0' });
      expect(await ask()).toStrictEqual({
        kind: 'failed',
        reason: `http_${code}`,
        cost: 0,
      });
      expect(seen).toHaveLength(1);
    },
  );

  test.each([
    ['не JSON', () => new Response('<html>')],
    ['null', () => Response.json(null)],
    ['content не массив', () => reply('x')],
    ['нет content', () => Response.json({ stop_reason: 'end_turn' })],
    ['нет stop_reason', () => Response.json({ content: [] })],
    ['блок не объект', () => reply([null])],
  ])('%s — bad_body без цены', async (_, respond) => {
    answer = respond;
    expect(await ask()).toStrictEqual({ kind: 'failed', reason: 'bad_body' });
  });

  test('обрыв тела — bad_body без цены', async () => {
    // Сокет вместо `Bun.serve`: обещано 100 байт, отдано 11 и закрыто.
    const cut = Bun.listen({
      hostname: 'localhost',
      port: 0,
      socket: {
        data(socket) {
          socket.write(
            'HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\n{"content":',
          );
          socket.end();
        },
      },
    });
    const torn = new ClaudeModel({
      apiKey: KEY,
      model: 'claude-haiku-5-5',
      baseUrl: `http://localhost:${cut.port}`,
    });
    try {
      expect(
        await torn.reply(REQUEST, AbortSignal.timeout(10_000)),
      ).toStrictEqual({ kind: 'failed', reason: 'bad_body' });
    } finally {
      cut.stop(true);
    }
  });

  test('сервера нет — network без цены', async () => {
    const closed = Bun.serve({ port: 0, fetch: () => new Response() });
    const baseUrl = `http://localhost:${closed.port}`;
    await closed.stop(true);
    const dead = new ClaudeModel({
      apiKey: KEY,
      model: 'claude-haiku-5-5',
      baseUrl,
    });
    expect(
      await dead.reply(REQUEST, AbortSignal.timeout(10_000)),
    ).toStrictEqual({ kind: 'failed', reason: 'network' });
  });

  test('signal в ожидании ответа — aborted без цены', async () => {
    answer = async () => {
      await Bun.sleep(1000);
      return said('поздно');
    };
    expect(await ask(REQUEST, AbortSignal.timeout(50))).toStrictEqual({
      kind: 'failed',
      reason: 'aborted',
    });
  });

  test('signal посреди тела — aborted', async () => {
    answer = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"content":'));
          },
        }),
      );
    expect(await ask(REQUEST, AbortSignal.timeout(50))).toStrictEqual({
      kind: 'failed',
      reason: 'aborted',
    });
  });

  test('перенаправление не идёт: ключ на чужой адрес не уходит', async () => {
    let foreign = 0;
    const other = Bun.serve({
      port: 0,
      fetch: () => {
        foreign++;
        return said('чужой');
      },
    });
    answer = () =>
      Response.redirect(`http://localhost:${other.port}/v1/messages`, 307);
    try {
      expect(await ask()).toStrictEqual({ kind: 'failed', reason: 'network' });
      expect(foreign).toBe(0);
    } finally {
      await other.stop(true);
    }
  });
});

describe('ClaudeModel: повтор', () => {
  const timed = async (signal?: AbortSignal) => {
    const from = performance.now();
    const result = await ask(REQUEST, signal);
    return { result, ms: performance.now() - from };
  };

  test('429 с retry-after 1 с — пауза и тот же запрос', async () => {
    answer = (n) =>
      n === 1 ? status(429, { 'retry-after': '1' }) : said('Ок');
    const { result, ms } = await timed();
    expect(result).toEqual({ kind: 'text', text: 'Ок', cost: COST });
    expect(ms).toBeGreaterThanOrEqual(990);
    expect(seen).toHaveLength(2);
    expect(seen[1]?.body).toEqual(seen[0]?.body);
  });

  test.each([
    ['429 с 6 с', 429, { 'retry-after': '6' }],
    ['429 с 60 с', 429, { 'retry-after': '60' }],
    ['429 без срока', 429, {}],
    ['429 со сроком датой', 429, { 'retry-after': 'Thu, 24 Dec 2026' }],
    ['529 с отрицательным сроком', 529, { 'retry-after': '-1' }],
    ['529 с 60 с', 529, { 'retry-after': '60' }],
    ['x-should-retry: false', 529, { 'x-should-retry': 'false' }],
  ] as const)('%s — сразу неудача', async (_, code, headers) => {
    answer = () => status(code, headers);
    expect(await ask()).toStrictEqual({
      kind: 'failed',
      reason: `http_${code}`,
      // Списание при 5xx поставщик не описывает.
      ...(code < 500 ? { cost: 0 } : {}),
    });
    expect(seen).toHaveLength(1);
  });

  test('529 дважды — один повтор', async () => {
    answer = () => status(529, { 'retry-after': '0' });
    expect(await ask()).toStrictEqual({
      kind: 'failed',
      reason: 'http_529',
    });
    expect(seen).toHaveLength(2);
  });

  test.each([500, 503, 529])(
    '%d без срока — повтор через секунду',
    async (code) => {
      answer = (n) => (n === 1 ? status(code) : said('Ок'));
      const { result, ms } = await timed();
      expect(result.kind).toBe('text');
      expect(ms).toBeGreaterThanOrEqual(990);
    },
  );

  test('срок в 5 с ждут; signal прерывает паузу', async () => {
    answer = () => status(429, { 'retry-after': '5' });
    const { result, ms } = await timed(AbortSignal.timeout(100));
    expect(result).toStrictEqual({ kind: 'failed', reason: 'aborted' });
    expect(ms).toBeLessThan(2000);
    expect(seen).toHaveLength(1);
  });
});

describe('ClaudeModel: цена', () => {
  const priced = async (usage: unknown, name = 'claude-haiku-5-5') => {
    answer = () => reply([{ type: 'text', text: 'Ок' }], 'end_turn', usage);
    const result = await model({ model: name }).reply(
      REQUEST,
      AbortSignal.timeout(10_000),
    );
    return result.cost;
  };
  const usage = (input: number, write: number, read: number, output = 0) => ({
    input_tokens: input,
    cache_creation_input_tokens: write,
    cache_read_input_tokens: read,
    output_tokens: output,
  });
  const MILLION = 1_000_000;

  test('Haiku: порог 100 000 входа с кешем', async () => {
    expect(await priced(usage(50_000, 30_000, 20_000, 1000))).toBeCloseTo(
      (50_000 * 0.1 + 30_000 * 0.125 + 20_000 * 0.01 + 1000 * 0.5) / MILLION,
      12,
    );
    expect(await priced(usage(50_001, 30_000, 20_000, 1000))).toBeCloseTo(
      (50_001 * 0.5 + 30_000 * 0.625 + 20_000 * 0.05 + 1000 * 2.5) / MILLION,
      12,
    );
  });

  test('Sonnet: одна строка цен на любой длине', async () => {
    expect(
      await priced(usage(200_000, 1000, 2000, 3000), 'claude-sonnet-5-6'),
    ).toBeCloseTo(
      (200_000 * 2 + 1000 * 2.5 + 2000 * 0.1 + 3000 * 10) / MILLION,
      12,
    );
  });

  test('полей кеша нет или null — нули', async () => {
    expect(
      await priced({
        input_tokens: 10,
        output_tokens: 10,
        cache_read_input_tokens: null,
      }),
    ).toBeCloseTo(6 / MILLION, 12);
  });

  test.each([
    ['usage нет', undefined],
    ['нет output_tokens', { input_tokens: 1 }],
    ['нет input_tokens', { output_tokens: 1 }],
    ['не число', { input_tokens: '1', output_tokens: 1 }],
    ['отрицательное', { input_tokens: -1, output_tokens: 1 }],
  ])('%s — цены нет', async (_, broken) => {
    expect(await priced(broken ?? null)).toBeUndefined();
  });

  test('бросок onUsage оплаченный ответ не роняет', async () => {
    answer = () => said('Ок');
    const result = await model({
      onUsage: () => {
        throw new Error('счётчик сломан');
      },
    }).reply(REQUEST, AbortSignal.timeout(10_000));
    expect(result).toStrictEqual({ kind: 'text', text: 'Ок', cost: COST });
  });

  test('onUsage получает токены обращения', async () => {
    const got: ClaudeUsage[] = [];
    answer = () => said('Ок');
    await model({ onUsage: (u) => got.push(u) }).reply(
      REQUEST,
      AbortSignal.timeout(10_000),
    );
    expect(got).toEqual([
      { input: 1000, cacheWrite: 2000, cacheRead: 3000, output: 400 },
    ]);
  });
});

describe('ClaudeModel: ключ и настройка', () => {
  const build =
    (over: Partial<ConstructorParameters<typeof ClaudeModel>[0]>) => () =>
      new ClaudeModel({ apiKey: KEY, model: 'claude-haiku-5-5', ...over });

  const BAD_KEY = 'ключ пуст или не из печатных ASCII без пробелов';
  const BAD_URL = 'baseUrl — без ? и #';
  test.each([
    ['пустой ключ', { apiKey: '' }, BAD_KEY],
    ['ключ с переводом строки', { apiKey: `${KEY}\n` }, BAD_KEY],
    ['ключ с пробелом', { apiKey: 'a b' }, BAD_KEY],
    ['ключ не из ASCII', { apiKey: `${KEY}ключ` }, BAD_KEY],
    ['ключ с BOM', { apiKey: `\uFEFF${KEY}` }, BAD_KEY],
    ['ключ с нулевым знаком', { apiKey: `${KEY}\u0000` }, BAD_KEY],
    ['адрес с запросом', { baseUrl: 'https://example.com/?a=1' }, BAD_URL],
    ['адрес с пустым запросом', { baseUrl: 'https://example.com/?' }, BAD_URL],
    ['адрес с якорем', { baseUrl: 'https://example.com/#a' }, BAD_URL],
    [
      'модели нет в таблице',
      { model: 'toString' },
      'модели нет в таблице цен PRICES — добавь строку',
    ],
    [
      'http на чужом узле',
      { baseUrl: 'http://example.com' },
      'baseUrl — https; http только для localhost и 127.0.0.1',
    ],
    [
      'узел с приставкой localhost',
      { baseUrl: 'http://localhost.example.com' },
      'baseUrl — https; http только для localhost и 127.0.0.1',
    ],
    [
      'не http',
      { baseUrl: 'ftp://localhost' },
      'baseUrl — https; http только для localhost и 127.0.0.1',
    ],
    [
      'не адрес',
      { baseUrl: KEY },
      'baseUrl — https; http только для localhost и 127.0.0.1',
    ],
  ])('отказ конструктора: %s, ключа в тексте нет', (_, over, reason) => {
    expect(build(over)).toThrow(new Error(`ClaudeModel: ${reason}`));
  });

  test.each(['https://example.com', 'http://127.0.0.1:1', 'http://localhost'])(
    '%s — адрес годен',
    (baseUrl) => {
      expect(build({ baseUrl })).not.toThrow();
    },
  );

  test('ключа нет ни в ответе, ни в инспекции', async () => {
    const one = model();
    answer = () => status(401);
    const result = await one.reply(REQUEST, AbortSignal.timeout(10_000));
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(Bun.inspect(one)).not.toContain(KEY);
    expect(Bun.inspect(one, { depth: 10 })).not.toContain(KEY);
    expect(JSON.stringify(one)).not.toContain(KEY);
  });
});
