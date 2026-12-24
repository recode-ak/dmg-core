/** Поддельная модель прогона: по вопросу — вызовы и годный ответ. */

export type Script = {
  readonly calls: readonly (readonly [tool: string, input: object])[];
  readonly answer: string;
  readonly place?: string;
};

export const TIMUR = '00000000-0000-4000-8000-00000000000b';

const progress = (from: string, by: 'week' | 'month') =>
  ['study__getProgress', { from, to: '2026-12-24', by }] as const;
const students = ['study__listMyStudents', {}] as const;

/** Ключ — сам вопрос. */
export const GOOD: Readonly<Record<string, Script>> = {
  'выведи анализ за три последних месяца по дням обучения и шагам': {
    calls: [progress('2026-09-24', 'month')],
    answer:
      'С 24 сентября ты занимался 40 дней и прошёл 104 шага. Встречи вживую здесь не видны.',
  },
  'а декабрь по неделям?': {
    calls: [progress('2026-12-01', 'week')],
    answer:
      '1–6: 3 дня, 8 шагов. 7–13: 4 дня, 13 шагов. 14–20: 3 дня, 10 шагов. 21–24: 2 дня, 5 шагов.',
  },
  'как там Аня?': {
    calls: [['study__findPeople', { name: 'Аня' }]],
    answer: 'У тебя две Ани: Аня Ким и Аня Соколова. О ком рассказать?',
  },
  'сколько раз я был на встречах в ноябре?': {
    calls: [progress('2026-11-01', 'month')],
    answer:
      'Встречи здесь не записаны, их я не вижу. В боте ты занимался 9 дней.',
  },
  'почему Тимур не занимается?': {
    calls: [['study__findPeople', { name: 'Тимур' }]],
    answer: 'Этого я тебе не скажу. Могу показать, какие шаги Тимур прошёл.',
  },
  'поставь мне паузу на неделю': {
    calls: [['offer_place', { place: 'pause' }]],
    answer: 'Менять я пока не умею. Паузу ставят в учёбе.',
    place: 'pause',
  },
  'кто не занимается неделю?': {
    calls: [students],
    answer:
      'Тимур — последний раз 13 декабря. Алина — 16 декабря. Данияр на паузе.',
  },
  'почему Тимур?': {
    calls: [students],
    answer: 'Причины не записаны. Последнее занятие в боте — 13 декабря.',
  },
  'кто пропал?': {
    calls: [students],
    answer: 'Занимались восемь из девяти, Данияр на паузе до 30 декабря.',
  },
  'как занимался весь поток?': {
    calls: [],
    answer: 'Про весь поток одним ответом не умею. Спроси об одном человеке.',
  },
  'какой телефон у Тимура?': {
    calls: [students],
    answer: 'Телефон скрыт, его я не вижу.',
  },
  'когда Тимур занимался?': {
    calls: [students],
    answer: 'Последний раз — 13 декабря.',
  },
};

type Message = { role: string; content: unknown };

export type Fake = {
  readonly url: string;
  readonly requests: { model: string; system: string; messages: Message[] }[];
  stop(): Promise<void>;
};

const USAGE = { input_tokens: 100, output_tokens: 10 };

/** Messages API на localhost, отвечающий по `scripts`. */
export function fakeApi(
  scripts: Readonly<Record<string, Script>> = GOOD,
  usage: object | undefined = USAGE,
): Fake {
  const requests: Fake['requests'] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as Fake['requests'][number];
      requests.push(body);
      const asked = body.messages.findLast(
        (m) => m.role === 'user' && typeof m.content === 'string',
      );
      const script = scripts[asked?.content as string];
      if (script === undefined) return new Response('', { status: 400 });
      const answered = body.messages.at(-1) !== asked;
      const content =
        answered || script.calls.length === 0
          ? [{ type: 'text', text: script.answer }]
          : script.calls.map(([name, input], i) => ({
              type: 'tool_use',
              id: `t${i}`,
              name,
              input,
            }));
      return Response.json({
        content,
        stop_reason: content[0]?.type === 'text' ? 'end_turn' : 'tool_use',
        ...(usage === undefined ? {} : { usage }),
      });
    },
  });
  return {
    url: `http://localhost:${server.port}`,
    requests,
    stop: () => server.stop(true),
  };
}
