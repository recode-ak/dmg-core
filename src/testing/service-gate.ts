import * as v from 'valibot';
import {
  bare,
  CALLER_HEADER,
  decodeHeader,
  readJson,
  targetOf,
  WireCommand,
} from '../app/remote/command-wire';
import { Caller } from '../kernel/caller/caller';

/** Команда или чтение, пришедшие к сервису. */
export type ServiceCall = {
  readonly module: string;
  readonly uc: string;
  readonly input: unknown;
  readonly caller: Caller;
};

/**
 * Что случилось с вызовом: `refused` — до сервиса не дошло; `lost` — сервис
 * исполнил, ответ потерян; `silent` — не дошло и ответа нет, пока клиент не
 * ушёл по своему сроку (часы машины). Функция — остальное: `pass()` исполняет
 * вызов, вернуть можно любой ответ.
 */
export type ServiceBreak =
  | 'refused'
  | 'lost'
  | 'silent'
  | ((pass: () => Promise<Response>) => Promise<Response>);

type Rule = {
  readonly matches: (call: ServiceCall) => boolean;
  readonly how: ServiceBreak;
  readonly restored: PromiseWithResolvers<void>;
};

const COMMAND_PATH = /^\/api\/([^/]+)$/;

/** Ответ не по протоколу: у клиента — `SERVICE_UNAVAILABLE`. */
const down = () => new Response(null, { status: 503 });

/**
 * Дверь перед сервисом другого приложения для тестов: ломает вызовы по имени
 * операции, прочее пропускает. `service` — `CommandEndpoint.handle` или
 * прокси к адресу; слушает порт раннер теста. Не команда (шина, `GET`) идёт
 * как есть.
 * @see docs/guides/external-service.md
 */
export class ServiceGate {
  private readonly calls: ServiceCall[] = [];
  private rules: Rule[] = [];

  constructor(
    private readonly service: (request: Request) => Promise<Response>,
  ) {}

  /** Пришедшие вызовы по порядку — и сломанные; что исполнено, знает сервис. */
  get received(): readonly ServiceCall[] {
    return this.calls;
  }

  /**
   * Ломает вызовы операции `which` или подошедшие под условие; подошло
   * несколько — действует заданный последним. Возвращает снятие этого сбоя:
   * молчащие вызовы получают отказ, не исполняясь; повтор — без ошибки.
   */
  break(
    which: string | ((call: ServiceCall) => boolean),
    how: ServiceBreak,
  ): () => void {
    const rule: Rule = {
      matches:
        typeof which === 'string'
          ? (call: ServiceCall) => call.uc === which
          : which,
      how,
      restored: Promise.withResolvers(),
    };
    this.rules.unshift(rule);
    return () => {
      this.rules = this.rules.filter((one) => one !== rule);
      rule.restored.resolve();
    };
  }

  readonly handle = async (request: Request): Promise<Response> => {
    const pass = () => this.service(request);
    const call = await read(request);
    if (call === undefined) return pass();
    this.calls.push(call);
    const rule = this.rules.find(({ matches }) => matches(call));
    if (rule === undefined) return pass();
    const { how, restored } = rule;
    if (typeof how === 'function') return how(pass);
    if (how === 'lost') await (await pass()).arrayBuffer();
    if (how === 'silent') {
      await Promise.race([restored.promise, aborted(request.signal)]);
    }
    return down();
  };
}

/** Клиент ушёл, не дождавшись. */
function aborted(signal: AbortSignal): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  if (signal.aborted) resolve();
  signal.addEventListener('abort', () => resolve(), { once: true });
  return promise;
}

/** Вызов по проводу; не команда — `undefined`. Тело запроса остаётся сервису. */
async function read(request: Request): Promise<ServiceCall | undefined> {
  const module = COMMAND_PATH.exec(targetOf(request).pathname)?.[1];
  if (module === undefined || request.method !== 'POST') return undefined;
  const body = await readJson(new Response(request.clone().body));
  const command = v.safeParse(WireCommand, 'json' in body ? body.json : null);
  if (!command.success) return undefined;
  const { uc, input } = command.output;
  try {
    const caller = Caller.fromJSON(
      decodeHeader(request.headers.get(CALLER_HEADER)),
      bare,
    );
    return { module, uc, input, caller };
  } catch {
    return undefined;
  }
}
