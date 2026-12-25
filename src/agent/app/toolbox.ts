import type { Logger } from '#core/app/context';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import { Trace } from '#core/kernel/trace/trace';
import type { AgentCall, AgentMessage, AgentTool } from './agent-model';
import {
  OFFER_PLACE,
  type ToolNameRefusal,
  toolNameRefusal,
} from './check-deps';
import { errorMeta } from './log-meta';
import type { ToolResult, ToolSet } from './tool-set';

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

/**
 * Инструменты одного вопроса: кому какой вызов и что ответить модели.
 * @see src/agent/app/tools.test.ts
 */
export class Toolbox<U extends Identified> {
  private offered: string | undefined;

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

  /** Вызовы одного обращения идут разом, ответы — в их порядке. */
  run(calls: readonly AgentCall[]): Promise<Result[]> {
    return Promise.all(
      calls.map(async (call) => ({ id: call.id, ...(await this.one(call)) })),
    );
  }

  private async one({ tool, input }: AgentCall): Promise<ToolResult> {
    const { caller, trace, timeZone, signal } = this.spec;
    if (tool === OFFER_PLACE && Object.keys(this.spec.places).length > 0) {
      return this.offer(input);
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
      // Свой набор мимо типов: ответ без текста модели не отдать.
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
