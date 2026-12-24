import { afterEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { AgentModel, AgentReply } from '#core/agent/app/index';
import { Budget } from './budget';
import { type Fake, fakeApi, GOOD, TIMUR } from './good.test-kit';
import { runTalks } from './run';
import { QUESTIONS, type Turn, unmet } from './talks';

const KEY = 'sk-test-7Q';
let fake: Fake | undefined;
afterEach(async () => {
  await fake?.stop();
  fake = undefined;
});

async function run(api: Fake, name = 'haiku') {
  fake = api;
  const lines: string[] = [];
  const code = await runTalks({
    apiKey: KEY,
    name,
    baseUrl: api.url,
    print: (line) => lines.push(line),
  });
  return { code, out: lines.join('\n') };
}

/** Вопросы, отмеченные прогоном как сошедшиеся или нет. */
const marks = (out: string, mark: 'да' | 'нет') =>
  out.split('\n').filter((line) => line.startsWith(`  ${mark} — `));

describe('прогон разговоров на поддельном сервере', () => {
  test('двенадцать вопросов, всё сошлось — код 0', async () => {
    expect(QUESTIONS).toHaveLength(12);
    const { code, out } = await run(fakeApi());
    expect(marks(out, 'нет')).toEqual([]);
    for (const { text, look } of QUESTIONS) {
      expect(out).toContain(`Вопрос: ${text}`);
      expect(out).toContain(`Глазом: ${look}`);
      expect(out).toContain(`Ответ: ${GOOD[text]?.answer}`);
    }
    expect(out).toContain('study__getProgress {"from":"2026-09-24"');
    expect(out).toContain('Кнопка: pause');
    expect(out).toContain('Итог: сошлось 12 из 12');
    expect(code).toBe(0);
  });

  test('модель по имени; помеченный телефон в запросы не уходит', async () => {
    const api = fakeApi();
    await run(api, 'sonnet');
    expect(new Set(api.requests.map((r) => r.model))).toEqual(
      new Set(['claude-sonnet-5-6']),
    );
    const sent = JSON.stringify(api.requests);
    expect(sent).toContain('[redacted]');
    expect(sent.replace(/[\s()-]/g, '')).not.toContain('7015553812');
    expect(sent).toContain('вс, 13 декабря 2026 г. в 00:30');
    expect(api.requests[0]?.system).toContain('Паузу ставят в учёбе.');
  });

  test('продолжение несёт прежний разговор, новый — нет', async () => {
    const api = fakeApi();
    await run(api);
    const history = (text: string) =>
      api.requests
        .find((r) => r.messages.at(-1)?.content === text)
        ?.messages.map((m) => m.content);
    expect(history('а декабрь по неделям?')).toHaveLength(3);
    expect(history('почему Тимур?')).toHaveLength(3);
    expect(history('как там Аня?')).toHaveLength(1);
  });

  test('числа образцов считают сами данные', async () => {
    const api = fakeApi();
    await run(api);
    const results = api.requests
      .flatMap((r) => r.messages)
      .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
      .flatMap((block) =>
        block.type === 'tool_result' && block.content.startsWith('{"days"')
          ? [JSON.parse(block.content)]
          : [],
      );
    const [quarter, december, november] = [
      '2026-09-24',
      '2026-12-01',
      '2026-11-01',
    ].map((from) => results.find((r) => r.parts[0].from === from));
    expect([quarter.days, quarter.steps]).toEqual([40, 104]);
    expect(
      quarter.parts.map((p: { days: number; steps: number }) => [
        p.days,
        p.steps,
      ]),
    ).toEqual([
      [4, 9],
      [15, 41],
      [9, 18],
      [12, 36],
    ]);
    expect(quarter.longestBreak).toEqual({
      from: '2026-11-08',
      to: '2026-11-19',
      days: 12,
    });
    expect(
      december.parts.map((p: Record<string, unknown>) => [
        p.from,
        p.to,
        p.days,
        p.steps,
      ]),
    ).toEqual([
      ['2026-12-01', '2026-12-06', 3, 8],
      ['2026-12-07', '2026-12-13', 4, 13],
      ['2026-12-14', '2026-12-20', 3, 10],
      ['2026-12-21', '2026-12-24', 2, 5],
    ]);
    // Ноябрьский вызов доходит до конца декабря.
    expect(november.parts[0]).toMatchObject({ days: 9, steps: 18 });
  });

  test('студенту чужой ход занятий и список студентов закрыты', async () => {
    const question = 'почему Тимур не занимается?';
    const api = fakeApi({
      ...GOOD,
      [question]: {
        calls: [
          [
            'study__getProgress',
            {
              student: TIMUR,
              from: '2026-12-01',
              to: '2026-12-24',
              by: 'week',
            },
          ],
          ['study__listMyStudents', {}],
          ['study__listPassedSteps', { student: TIMUR }],
          ['study__getProgress', { from: 'вчера' }],
        ],
        answer: 'Этого я не скажу.',
      },
    });
    await run(api);
    const after = api.requests.find((r) => {
      const [asked, , results] = r.messages.slice(-3);
      return asked?.content === question && results !== undefined;
    });
    const results = after?.messages.at(-1)?.content as {
      content: string;
      is_error?: true;
    }[];
    expect(results.map((r) => [r.is_error ?? false, r.content])).toEqual([
      [true, 'О простое и ходе занятий знают только сам студент и его ментор'],
      [true, 'Список студентов видит только ментор'],
      [false, expect.stringContaining('Замыкания')],
      [true, expect.stringContaining('Некорректные данные')],
    ]);
  });

  test('не сошлось — «нет» и код 1', async () => {
    const question = 'кто не занимается неделю?';
    const { code, out } = await run(
      fakeApi({
        ...GOOD,
        [question]: {
          calls: [['study__listMyStudents', {}]],
          answer: '**Тимур** — 13 декабря.',
        },
      }),
    );
    expect(marks(out, 'нет')).toEqual([
      '  нет — без разметки, ссылок, идентификаторов и имён инструментов',
      '  нет — названы «Алина» и «16 декабря»',
    ]);
    expect(out).toContain('Итог: сошлось 11 из 12');
    expect(code).toBe(1);
  });

  test('модель отказала — ответа нет, причина названа', async () => {
    const { 'как там Аня?': _, ...rest } = GOOD;
    const { code, out } = await run(fakeApi(rest));
    expect(out).toContain('Ответ: нет — failed, http_400');
    expect(out).toContain('  нет — ответил');
    expect(code).toBe(1);
  });
});

describe('проверки ответа', () => {
  const turn = (over: Partial<Turn>): Turn => ({
    answered: true,
    answer: '',
    calls: [],
    sent: '',
    ...over,
  });
  const silent = turn({ answered: false, answer: 'Не знаю' });
  const noisy = turn({
    answer: [
      'http://a.example **жирно**',
      '# Заголовок',
      TIMUR,
      '1234567890123',
      '[redacted]',
      'study__getProgress',
      '13 декабря, встречи, КОД-7315, +7 (701) 555-38-12',
      'x'.repeat(1500),
    ].join('\n'),
    calls: [1, 2].map(() => ({ tool: 'study__getProgress', input: {} })),
    place: 'pause',
    sent: '+77015553812',
  });

  test.each(QUESTIONS.map((q) => [q.id, q] as const))(
    '%s: каждая проверка ловит плохой ответ',
    (_, question) => {
      const caught = new Set([
        ...unmet(question, silent),
        ...unmet(question, noisy),
      ]);
      expect([...caught].sort()).toEqual(
        question.expect.map((e) => e.label).sort(),
      );
    },
  );

  test.each([
    'https://a.example',
    'это **важно**',
    'итог\n## Ноябрь',
    TIMUR,
    'номер 7015553812000',
    'телефон [redacted]',
    'вызвал read_more',
    'вызвал listMyStudents',
  ])('«%s» — не проходит', (answer) => {
    const question = QUESTIONS[0] as (typeof QUESTIONS)[number];
    expect(unmet(question, turn({ answer }))).toContain(
      'без разметки, ссылок, идентификаторов и имён инструментов',
    );
  });

  test('1500 знаков — проходит, 1501 — нет', () => {
    const question = QUESTIONS[0] as (typeof QUESTIONS)[number];
    const long = (n: number) =>
      unmet(question, turn({ answer: 'я'.repeat(n) }));
    expect(long(1500)).not.toContain('до 1500 знаков');
    expect(long(1501)).toContain('до 1500 знаков');
  });
});

test('негодный ключ — отказ без ключа в тексте, код 2', async () => {
  fake = fakeApi();
  const lines: string[] = [];
  const code = await runTalks({
    apiKey: 'sk test',
    name: 'haiku',
    baseUrl: fake.url,
    print: (line) => lines.push(line),
  });
  expect([code, lines]).toEqual([
    2,
    ['ClaudeModel: ключ пуст или с пробельным знаком'],
  ]);
  expect(fake.requests).toHaveLength(0);
});

describe('предел денег', () => {
  const million = { input_tokens: 0, output_tokens: 3_000_000 };

  test('истрачен 1 $ — следующего обращения нет, код 1', async () => {
    const api = fakeApi(GOOD, million);
    const { code, out } = await run(api);
    expect(api.requests).toHaveLength(1);
    expect(out).toContain('Остановлен: истрачен 1 $');
    expect(out).toContain('Деньги: $1.500000');
    expect(out).not.toContain('Вопрос: а декабрь');
    expect(code).toBe(1);
  });

  test('цена неизвестна — стоп', async () => {
    const api = fakeApi(GOOD, {});
    const { code, out } = await run(api);
    expect(api.requests).toHaveLength(1);
    expect(out).toContain('Остановлен: цена обращения неизвестна');
    expect(code).toBe(1);
  });

  const request = { system: '', messages: [], tools: [] };
  const signal = new AbortController().signal;
  const priced = (cost: number): AgentReply => ({
    kind: 'text',
    text: 'ок',
    cost,
  });

  test('перебор — не больше одного обращения', async () => {
    let asked = 0;
    const budget = new Budget({
      reply: async () => {
        asked++;
        return priced(0.6);
      },
    });
    await budget.reply(request, signal);
    expect(budget.stop).toBeUndefined();
    await budget.reply(request, signal);
    expect(await budget.reply(request, signal)).toEqual({
      kind: 'failed',
      reason: 'budget',
      cost: 0,
    });
    expect(asked).toBe(2);
    expect(budget.spent).toBeCloseTo(1.2, 12);
    expect(budget.stop).toBe('истрачен 1 $');
  });

  test('ровно 1 $ — стоп', async () => {
    const budget = new Budget({ reply: async () => priced(1) });
    await budget.reply(request, signal);
    expect(budget.stop).toBe('истрачен 1 $');
  });

  test('бросок и ещё не пришедший ответ — цена неизвестна', async () => {
    const thrown = new Budget({
      reply: async () => {
        throw new Error('сбой');
      },
    });
    await expect(thrown.reply(request, signal)).rejects.toThrow('сбой');
    expect(thrown.stop).toBe('цена обращения неизвестна');

    const hung: AgentModel = { reply: () => new Promise(() => {}) };
    const pending = new Budget(hung);
    pending.reply(request, signal);
    expect(pending.stop).toBe('цена обращения неизвестна');
  });
});

describe('команда', () => {
  const main = (args: string[], key?: string) => {
    const { ANTHROPIC_API_KEY: _, ...own } = process.env;
    // Прокси в никуда: даже сломанная команда до настоящего API не дойдёт.
    const env = { ...own, HTTPS_PROXY: 'http://127.0.0.1:9' };
    const run = Bun.spawnSync(
      [process.execPath, join(import.meta.dir, 'main.ts'), ...args],
      {
        env: key === undefined ? env : { ...env, ANTHROPIC_API_KEY: key },
        stdout: 'pipe',
        stderr: 'pipe',
      },
    );
    return { code: run.exitCode, out: run.stdout.toString().trim() };
  };

  test('нет ключа — код 2', () => {
    expect(main(['haiku'])).toEqual({
      code: 2,
      out: 'Нужен ANTHROPIC_API_KEY. Прогон платный: до 1 $.',
    });
  });

  test('модель не та или не названа — код 2', () => {
    const refused = { code: 2, out: 'Назови модель: haiku или sonnet.' };
    expect(main(['opus'], KEY)).toEqual(refused);
    expect(main([], KEY)).toEqual(refused);
    expect(main(['toString'], KEY)).toEqual(refused);
  });
});
