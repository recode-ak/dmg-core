/** Прогон разговоров: вопрос → агент → проверки и счёт денег. */
import { agentApp, operations } from '#core/agent/app/agent.test-kit';
import type {
  AgentModel,
  AgentReply,
  AgentRequest,
} from '#core/agent/app/index';
import {
  ClaudeModel,
  type ClaudeUsage,
} from '#core/testing/example/agent/agent-example.claude-model';
import { AGENT_EXAMPLE_RULES } from '#core/testing/example/agent/agent-example.prompt';
import { TempDir } from '#core/testing/index';
import { Budget } from './budget';
import { asker, MANIFEST, studyTools, TIME_ZONE, type World } from './study';
import {
  QUESTIONS,
  type Question,
  suspects,
  TALKS,
  type Turn,
  unmet,
} from './talks';

const MODELS: Readonly<Record<string, string>> = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-6',
};

const PROMPT = `Ты — помощник в боте учёбы. Встречи вживую не записаны. Весь поток одним ответом не разбирай: предложи спросить об одном человеке или о том, кто не занимается. Паузу ставят в учёбе.

${AGENT_EXAMPLE_RULES}`;

export type RunSpec = {
  readonly apiKey: string | undefined;
  /** `haiku` или `sonnet`. */
  readonly name: string | undefined;
  /** Поддельный сервер проб; команда его не называет. */
  readonly baseUrl?: string;
  readonly print: (line: string) => void;
};

/** Что модель получила и какие вызовы назвала за один вопрос. */
class Recorder implements AgentModel {
  calls: Turn['calls'][number][] = [];
  sent: string[] = [];

  constructor(private readonly model: AgentModel) {}

  clear(): void {
    this.calls = [];
    this.sent = [];
  }

  async reply(request: AgentRequest, signal: AbortSignal): Promise<AgentReply> {
    this.sent.push(JSON.stringify(request));
    const reply = await this.model.reply(request, signal);
    if (reply.kind === 'calls') this.calls.push(...reply.calls);
    return reply;
  }
}

const NO_TOKENS: ClaudeUsage = {
  input: 0,
  cacheWrite: 0,
  cacheRead: 0,
  output: 0,
};

const added = (a: ClaudeUsage, b: ClaudeUsage, sign = 1): ClaudeUsage => ({
  input: a.input + sign * b.input,
  cacheWrite: a.cacheWrite + sign * b.cacheWrite,
  cacheRead: a.cacheRead + sign * b.cacheRead,
  output: a.output + sign * b.output,
});

const spentLines = (tokens: ClaudeUsage, money: number) => [
  `Токены: вход ${tokens.input}, запись кеша ${tokens.cacheWrite}, чтение кеша ${tokens.cacheRead}, выход ${tokens.output}`,
  `Деньги: $${money.toFixed(6)}`,
];

type Result = Turn & {
  /** Почему ответа нет: итог операции и код из лога. */
  readonly why?: string;
};

/** Один вопрос агенту. */
async function turn(
  app: ReturnType<typeof agentApp>,
  model: Recorder,
  text: string,
  fresh: boolean,
): Promise<Result> {
  model.clear();
  const logged = app.logs.length;
  const me = operations(app);
  const { outcome } = (await me.ask(text, fresh)) as { outcome: string };
  const { answer } = (outcome === 'answered' ? await me.answer() : {}) as {
    answer?: { text: string; place?: string };
  };
  const reason = app.logs
    .slice(logged)
    .map(({ meta }) => meta?.reason ?? meta?.step)
    .find((value) => value !== undefined);
  return {
    answered: answer !== undefined,
    answer: answer?.text ?? '',
    calls: model.calls,
    ...(answer?.place === undefined ? {} : { place: answer.place }),
    sent: model.sent.join('\n'),
    ...(answer === undefined
      ? { why: [outcome, reason].filter(Boolean).join(', ') }
      : {}),
  };
}

/** Печатает вопрос с проверками: сошлись ли факты и сколько пометок. */
function show(
  print: RunSpec['print'],
  world: World,
  question: Question,
  result: Result,
): { readonly met: boolean; readonly notes: number } {
  print(`\n=== ${question.id} (${asker(world).name}) ===`);
  print(`Вопрос: ${question.text}`);
  print(`Ответ: ${result.why ? `нет — ${result.why}` : result.answer}`);
  for (const call of result.calls) {
    print(`Вызов: ${call.tool} ${JSON.stringify(call.input)}`);
  }
  if (result.place !== undefined) print(`Кнопка: ${result.place}`);
  const missed = unmet(question, result);
  for (const { label } of question.expect) {
    print(`  ${missed.includes(label) ? 'нет' : 'да'} — ${label}`);
  }
  const doubts = suspects(question, result);
  for (const reason of doubts) print(`  проверь глазом: ${reason}`);
  print(`Глазом: ${question.look}`);
  return { met: missed.length === 0, notes: doubts.length };
}

/** Код выхода: 0 — факты сошлись, 1 — нет или стоп, 2 — запускать нечем. */
export async function runTalks({
  apiKey,
  name,
  baseUrl,
  print,
}: RunSpec): Promise<number> {
  if (apiKey === undefined || apiKey === '') {
    print('Нужен ANTHROPIC_API_KEY. Прогон платный: до 1 $.');
    return 2;
  }
  if (name === undefined || !Object.hasOwn(MODELS, name)) {
    print('Назови модель: haiku или sonnet.');
    return 2;
  }
  let tokens = NO_TOKENS;
  let claude: ClaudeModel;
  try {
    claude = new ClaudeModel({
      apiKey,
      model: MODELS[name] as string,
      ...(baseUrl === undefined ? {} : { baseUrl }),
      onUsage: (usage) => {
        tokens = added(tokens, usage);
      },
    });
  } catch (error) {
    print((error as Error).message);
    return 2;
  }
  const budget = new Budget(claude);
  const model = new Recorder(budget);

  let met = 0;
  let notes = 0;
  for (const { world, questions } of TALKS) {
    if (budget.stop !== undefined) break;
    using dir = TempDir.create('agent-talks-');
    const app = agentApp(dir, {
      prompt: PROMPT,
      model,
      manifest: MANIFEST,
      sets: [studyTools(world)],
      asker: () => asker(world),
      limits: { perMonth: 100, perDay: 100, timeZone: TIME_ZONE },
    });
    for (const [i, question] of questions.entries()) {
      if (budget.stop !== undefined) break;
      const before = { tokens, spent: budget.spent };
      const result = await turn(app, model, question.text, i === 0);
      const shown = show(print, world, question, result);
      if (shown.met) met++;
      notes += shown.notes;
      const used = added(tokens, before.tokens, -1);
      for (const line of spentLines(used, budget.spent - before.spent)) {
        print(line);
      }
    }
  }
  print('\n=== Всего ===');
  for (const line of spentLines(tokens, budget.spent)) print(line);
  if (budget.stop !== undefined) print(`Остановлен: ${budget.stop}.`);
  print(
    `Факты: ${met} из ${QUESTIONS.length}. Пометок глазом: ${notes}. Прочти все ответы: код не судит тон и смысл`,
  );
  return met === QUESTIONS.length && budget.stop === undefined ? 0 : 1;
}
