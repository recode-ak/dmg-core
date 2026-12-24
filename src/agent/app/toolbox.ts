import type { Logger } from '#core/app/context';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import type { AgentCall, AgentMessage, AgentTool } from './agent-model';
import {
  OFFER_PLACE,
  READ_MORE,
  type ToolNameRefusal,
  toolNameRefusal,
} from './check-deps';
import { errorMeta } from './log-meta';
import type { ToolResult, ToolSet } from './tool-set';

/** Вызовов инструментов, исполняемых за одно обращение к модели. */
const CALL_LIMIT = 8;
/** Знаков в одной части ответа, без пометки. */
const PART = 8000;
/** Где ищется перевод строки: столько знаков в конце части. */
const BREAK_WINDOW = 1000;
/** Знаков ответов на вопрос, после которых инструменты не исполняются. */
const TOTAL = 120_000;
const EXHAUSTED =
  'Больше данных на этот вопрос нет: ответь по тому, что есть, и скажи, чего не хватило.';

export type ToolboxSpec<U extends Identified> = {
  readonly sets: readonly ToolSet<U>[];
  readonly caller: Caller<U>;
  readonly trace: Trace;
  /** Пояс спросившего: наборы пишут в нём время. */
  readonly timeZone: string;
  readonly signal: AbortSignal;
  readonly logger: Logger;
  /** Места приложения из `AgentManifest`: ключ → слова для модели. */
  readonly places: Readonly<Record<string, string>>;
};

type Result = Extract<AgentMessage, { role: 'tools' }>['results'][number];

const refused = (text: string): ToolResult => ({ text, refused: true });

/** Негодный список инструментов на вопросе: чей набор и что не так. */
export class BadToolList extends Error {
  constructor(readonly refusal: ToolNameRefusal) {
    super('негодный список инструментов');
  }
}

type Long = { readonly texts: readonly string[]; readonly refused: boolean };

/** Длинные ответы вопроса: имя `rN` → части и признак отказа. */
class LongResults {
  private readonly parts = new Map<string, Long>();

  /** Короткий ответ — как есть; длинный — первая часть, имя — по порядку. */
  cut(result: ToolResult): ToolResult {
    if (result.text.length <= PART) return result;
    const name = `r${this.parts.size + 1}`;
    this.parts.set(name, {
      texts: split(result.text),
      refused: result.refused === true,
    });
    return this.part(name, 1);
  }

  read(input: unknown): ToolResult {
    const { result, part } = (input ?? {}) as {
      result?: unknown;
      part?: unknown;
    };
    const known =
      typeof result === 'string' ? this.parts.get(result) : undefined;
    if (known === undefined) {
      return refused('Такого ответа нет: вызови инструмент заново.');
    }
    const name = result as string;
    const { length } = known.texts;
    const found =
      Number.isInteger(part) && Number(part) >= 1 && Number(part) <= length;
    return found
      ? this.part(name, Number(part))
      : refused(`У ответа ${name} частей: ${length}.`);
  }

  private part(name: string, part: number): ToolResult {
    const { texts, refused: denied } = this.parts.get(name) as Long;
    const count = texts.length;
    const next =
      part === 1
        ? ` Дальше — read_more, part от 2 до ${count}. Пока не прочитано всё, не считай и не говори за весь ответ.`
        : '';
    const text = `${texts[part - 1]}\n\n[Часть ${part} из ${count} ответа ${name}.${next}]`;
    return denied ? refused(text) : { text };
  }
}

/** Склейка частей равна тексту; граница — по строке, если она близко. */
function split(text: string): string[] {
  const parts: string[] = [];
  let at = 0;
  while (text.length - at > PART) {
    let end = at + PART;
    const newline = text.lastIndexOf('\n', end - 1);
    if (newline >= end - BREAK_WINDOW) end = newline + 1;
    // Старшая половина суррогатной пары уходит в следующую часть.
    else if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end -= 1;
    parts.push(text.slice(at, end));
    at = end;
  }
  return [...parts, text.slice(at)];
}

/**
 * Инструменты одного вопроса: кому какой вызов и что ответить модели. Длинный
 * ответ идёт частями, всего на вопрос — не больше `TOTAL` знаков.
 * @see src/agent/app/parts.test.ts
 */
export class Toolbox<U extends Identified> {
  private offered: string | undefined;
  private readonly long = new LongResults();
  /** Знаков ответов отдано модели. */
  private given = 0;

  private constructor(
    private readonly spec: ToolboxSpec<U>,
    private readonly owners: ReadonlyMap<string, ToolSet<U>>,
    readonly tools: readonly AgentTool[],
  ) {}

  static async open<U extends Identified>(
    spec: ToolboxSpec<U>,
  ): Promise<Toolbox<U>> {
    const owners = new Map<string, ToolSet<U>>();
    const tools: AgentTool[] = [];
    const opened = await Promise.all(
      spec.sets.map(async (set) => {
        try {
          // Только `true`: `{ ok: false }` и `'false'` мимо типов — не доступ.
          return (await set.open(spec.caller)) === true ? set : undefined;
        } catch (error) {
          broken(spec, set, 'open', error);
          return undefined;
        }
      }),
    );
    const listed = opened.flatMap((set) =>
      set === undefined ? [] : [{ owner: set, tools: set.tools() }],
    );
    const refusal = toolNameRefusal(
      listed.map(({ owner, tools }) => ({ set: owner.name, tools })),
    );
    if (refusal !== undefined) throw new BadToolList(refusal);
    for (const { owner, tools: own } of listed) {
      for (const tool of own) {
        owners.set(tool.name, owner);
        tools.push(tool);
      }
    }
    if (tools.length > 0) tools.push(readMore());
    if (Object.keys(spec.places).length > 0) tools.push(offerPlace(spec));
    // След чтений: та же причина и цепочка, канал `agent`.
    const trace = Trace.fromJSON({
      ...spec.trace.toJSON(),
      channel: { name: 'agent' },
    });
    return new Toolbox({ ...spec, trace }, owners, tools);
  }

  /** Место под ответом — последнее названное моделью. */
  get place(): string | undefined {
    return this.offered;
  }

  /**
   * Вызовы одного обращения идут разом, ответы — в их порядке. Исчерпан ли
   * предел вопроса, решается до обращения; имена частям даются после всех
   * ответов — по порядку вызовов.
   */
  async run(calls: readonly AgentCall[]): Promise<Result[]> {
    const spent = this.given >= TOTAL;
    const answers = await Promise.all(
      calls.map((call, i) => this.answer(call, i, spent)),
    );
    return calls.map(({ id, tool }, i) => {
      const answer = answers[i] as ToolResult;
      // Кнопка в счёт не идёт; дочитанная часть уже нарезана.
      if (tool === OFFER_PLACE) return { id, ...answer };
      // Исполненное за пределом вопроса модели не раздаётся.
      if (this.given >= TOTAL) return { id, ...refused(EXHAUSTED) };
      const shown = tool === READ_MORE ? answer : this.long.cut(answer);
      this.given += shown.text.length;
      return { id, ...shown };
    });
  }

  private async answer(
    call: AgentCall,
    i: number,
    spent: boolean,
  ): Promise<ToolResult> {
    if (spent && call.tool !== OFFER_PLACE) {
      return refused(EXHAUSTED);
    }
    if (i >= CALL_LIMIT) {
      return refused(
        `Не больше ${CALL_LIMIT} вызовов за одно обращение: повтори этот следующим.`,
      );
    }
    return this.one(call);
  }

  private async one({ tool, input }: AgentCall): Promise<ToolResult> {
    const { caller, trace, timeZone, signal } = this.spec;
    if (tool === OFFER_PLACE && Object.keys(this.spec.places).length > 0) {
      return this.offer(input);
    }
    if (tool === READ_MORE && this.tools.some((t) => t.name === READ_MORE)) {
      return this.long.read(input);
    }
    const set = this.owners.get(tool);
    if (set === undefined) return refused('Такого инструмента нет.');
    try {
      const result = await set.call({
        tool,
        input,
        caller,
        trace,
        timeZone,
        signal,
      });
      // Свой набор мимо типов: без текста ответ не нарезать и не посчитать.
      if (typeof result.text !== 'string') {
        throw new TypeError('ответ инструмента без текста');
      }
      return result.refused ? refused(result.text) : { text: result.text };
    } catch (error) {
      broken(this.spec, set, 'call', error);
      return refused('Инструмент не ответил.');
    }
  }

  private offer(input: unknown): ToolResult {
    const { places } = this.spec;
    const place = (input as { place?: unknown } | null | undefined)?.place;
    if (typeof place !== 'string' || !Object.hasOwn(places, place)) {
      return refused(
        `Такого места нет. Есть: ${Object.keys(places).join(', ')}.`,
      );
    }
    this.offered = place;
    return { text: 'Кнопка появится под ответом.' };
  }
}

function readMore(): AgentTool {
  return {
    name: READ_MORE,
    description:
      'Дочитать длинный ответ инструмента. Имя ответа и число частей — в пометке под первой частью.',
    input: {
      type: 'object',
      properties: { result: { type: 'string' }, part: { type: 'integer' } },
      required: ['result', 'part'],
    },
  };
}

function offerPlace<U extends Identified>({
  places,
}: ToolboxSpec<U>): AgentTool {
  const listed = Object.entries(places)
    // Точку в конце ставит описание инструмента — своя её удвоила бы.
    .map(([key, words]) => `${key} — ${words.trim().replace(/\.+$/, '')}`)
    .join('; ');
  return {
    name: OFFER_PLACE,
    description: `Показать под ответом кнопку в место приложения. Места: ${listed}.`,
    input: {
      type: 'object',
      properties: { place: { type: 'string', enum: Object.keys(places) } },
      required: ['place'],
    },
  };
}

/** Сбой набора обмен не рвёт; в лог — без текста ошибки. */
function broken<U extends Identified>(
  { logger, trace, signal }: ToolboxSpec<U>,
  set: ToolSet<U>,
  step: 'open' | 'call',
  error: unknown,
): void {
  // Прерванный по сроку набор не сломан.
  if (signal.aborted) return;
  logger.error('ask', 'Набор инструментов не сработал', {
    set: set.name,
    step,
    correlationId: trace.correlationId,
    ...errorMeta(error),
  });
}
