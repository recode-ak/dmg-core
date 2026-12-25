import { setTimeout as sleep } from 'node:timers/promises';
import * as v from 'valibot';
import type {
  AgentMessage,
  AgentModel,
  AgentReply,
  AgentRequest,
} from '#core/agent/app/index';

/** Токены одного обращения — как их посчитал поставщик. */
export type ClaudeUsage = {
  readonly input: number;
  readonly cacheWrite: number;
  readonly cacheRead: number;
  readonly output: number;
};

export type ClaudeModelSpec = {
  /** Ключ API: окружение читает точка входа продукта, а не подключение. */
  readonly apiKey: string;
  readonly model: string;
  /** Свой шлюз или поддельный сервер проб; по умолчанию — поставщик. */
  readonly baseUrl?: string;
  readonly onUsage?: (usage: ClaudeUsage) => void;
};

const DEFAULT_URL = 'https://api.anthropic.com';
const VERSION = '2026-10-21';
const MAX_TOKENS = 4000;
const CACHE = { type: 'ephemeral' } as const;
/** Дольше этого повтора не ждём: у вопроса на всё минута. */
const LONGEST_PAUSE_MS = 5000;
/** Пауза перед повтором после 5xx без `retry-after`. */
const SERVER_PAUSE_MS = 1000;

const TOKENS = v.pipe(v.number(), v.integer(), v.minValue(0));
const Usage = v.object({
  input_tokens: TOKENS,
  cache_creation_input_tokens: v.nullish(TOKENS, 0),
  cache_read_input_tokens: v.nullish(TOKENS, 0),
  output_tokens: TOKENS,
});
const Body = v.object({
  stop_reason: v.string(),
  content: v.array(v.looseObject({ type: v.string() })),
});

type Block = v.InferOutput<typeof Body>['content'][number];

/**
 * Образец подключения к Claude — порт `AgentModel`: один запрос Messages API,
 * не больше одного повтора, токены обращения — в `onUsage`. Не бросает на ответе
 * и сети: сбой — `failed` с коротким кодом. Ни ключа, ни тела отказа наружу не
 * отдаёт. Негодная настройка — исключение конструктора.
 * @see src/testing/example/agent/agent-example.claude-model.test.ts
 */
export class ClaudeModel implements AgentModel {
  /** Ключ — только внутри функции: инспекция объекта его не покажет. */
  private readonly authorize: () => string;
  private readonly url: string;
  private readonly model: string;
  private readonly onUsage: ClaudeModelSpec['onUsage'];

  constructor({ apiKey, model, baseUrl, onUsage }: ClaudeModelSpec) {
    // Другой знак в заголовок не встанет: `fetch` бросал бы на каждом вопросе.
    if (!/^[\x21-\x7e]+$/.test(apiKey)) {
      refuse('ключ пуст или не из печатных ASCII без пробелов');
    }
    this.authorize = () => `Bearer ${apiKey}`;
    this.url = `${endpoint(baseUrl ?? DEFAULT_URL)}/v1/messages`;
    this.model = model;
    this.onUsage = onUsage;
  }

  async reply(request: AgentRequest, signal: AbortSignal): Promise<AgentReply> {
    const body = JSON.stringify(this.body(request));
    for (let attempt = 1; ; attempt++) {
      let response: Response;
      try {
        response = await this.post(body, signal);
      } catch {
        // Ошибку `fetch` не бросаем: в её тексте бывают заголовки.
        return failed(signal.aborted ? 'aborted' : 'network');
      }
      if (response.ok) return this.read(response, signal);
      // Тело отказа не читается: там бывает присланное нами.
      await response.body?.cancel().catch(() => {});
      const pause = attempt === 1 ? pauseBefore(response) : undefined;
      if (pause === undefined) {
        return failed(`http_${response.status}`);
      }
      // Прерванную паузу следующий `post` отдаст как `aborted`.
      await sleep(pause, undefined, { signal }).catch(() => {});
    }
  }

  private post(body: string, signal: AbortSignal): Promise<Response> {
    return fetch(this.url, {
      method: 'POST',
      // Иначе ключ уйдёт на адрес, названный в ответе.
      redirect: 'error',
      headers: {
        authorization: this.authorize(),
        'anthropic-version': VERSION,
        'content-type': 'application/json',
      },
      body,
      signal,
    });
  }

  /** Кеш — сверху и на последнем инструменте: `system` меняется каждую минуту. */
  private body({ system, messages, tools }: AgentRequest) {
    const declared = tools.map(({ name, description, input }, i) => ({
      name,
      description,
      input_schema: input,
      ...(i === tools.length - 1 ? { cache_control: CACHE } : {}),
    }));
    return {
      model: this.model,
      max_tokens: MAX_TOKENS,
      output_config: { effort: 'medium' },
      cache_control: CACHE,
      system,
      ...(declared.length === 0 ? {} : { tools: declared }),
      messages: messages.map(sent),
    };
  }

  private async read(
    response: Response,
    signal: AbortSignal,
  ): Promise<AgentReply> {
    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      return failed(signal.aborted ? 'aborted' : 'bad_body');
    }
    if (!v.is(Body, raw)) return failed('bad_body');
    // Блоки — из присланного, а не из разбора: `carry` возвращается как был.
    const { content, stop_reason } = raw;
    this.report((raw as { usage?: unknown }).usage);
    if (stop_reason === 'tool_use') {
      return { kind: 'calls', calls: calls(content), carry: content };
    }
    // Обрезанный и отклонённый ответ врёт: человеку он не идёт.
    if (stop_reason !== 'end_turn') return failed(stop_reason);
    return { kind: 'text', text: textOf(content) };
  }

  /** Токены в `onUsage`; не разобрались — он не зовётся. */
  private report(usage: unknown): void {
    const parsed = v.safeParse(Usage, usage);
    if (!parsed.success) return;
    try {
      this.onUsage?.({
        input: parsed.output.input_tokens,
        cacheWrite: parsed.output.cache_creation_input_tokens,
        cacheRead: parsed.output.cache_read_input_tokens,
        output: parsed.output.output_tokens,
      });
    } catch {
      // Счётчик продукта оплаченного ответа не отменяет.
    }
  }
}

/** Адрес без косой черты в конце; `http` — только на своей машине. */
function endpoint(baseUrl: string): string {
  const url = URL.parse(baseUrl);
  const local =
    url?.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  if (url === null || (url.protocol !== 'https:' && !local)) {
    refuse('baseUrl — https; http только для localhost и 127.0.0.1');
  }
  // Иначе путь запроса приклеится к ним.
  if (/[?#]/.test(url.href)) refuse('baseUrl — без ? и #');
  return url.href.replace(/\/+$/, '');
}

/**
 * Пауза перед единственным повтором; `undefined` — повторять нечего: запрос
 * не тот, поставщик не велит, срок длиннее нашего или у 429 не назван.
 */
function pauseBefore({ status, headers }: Response): number | undefined {
  if (headers.get('x-should-retry') === 'false') return undefined;
  if (status !== 429 && status < 500) return undefined;
  const after = headers.get('retry-after');
  if (after === null) return status === 429 ? undefined : SERVER_PAUSE_MS;
  const pause = Number(after) * 1000;
  return pause >= 0 && pause <= LONGEST_PAUSE_MS ? pause : undefined;
}

/** Сообщение порта → сообщение Messages API. */
function sent(message: AgentMessage) {
  if (message.role === 'user') return { role: 'user', content: message.text };
  if (message.role === 'tools') {
    const results = message.results.map(({ id, text, refused }) => ({
      type: 'tool_result',
      tool_use_id: id,
      content: text,
      ...(refused ? { is_error: true } : {}),
    }));
    return { role: 'user', content: results };
  }
  // Ответ с вызовами — весь `content`, как пришёл: там блоки размышления.
  return {
    role: 'assistant',
    content: 'text' in message ? message.text : message.carry,
  };
}

function calls(content: readonly Block[]) {
  return content
    .filter(({ type }) => type === 'tool_use')
    .map((block) => ({
      id: block.id as string,
      tool: block.name as string,
      input: block.input,
    }));
}

function textOf(content: readonly Block[]): string {
  return content
    .filter(({ type }) => type === 'text')
    .map((block) => block.text)
    .join('');
}

function failed(reason: string) {
  return { kind: 'failed' as const, reason };
}

function refuse(reason: string): never {
  throw new Error(`ClaudeModel: ${reason}`);
}
