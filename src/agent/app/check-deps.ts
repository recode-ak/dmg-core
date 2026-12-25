import type { Identified } from '#core/kernel/caller/caller';
import type { AgentTool } from './agent-model';
import type { AgentModuleDeps } from './create-agent-module';

/** Больше таймер не держит: срок вышел бы сразу. */
const LIMIT_MAX = 2_147_483_647;

const TOOL_NAME = /^[A-Za-z0-9_-]{1,128}$/;

/** Свой инструмент пакета: кнопка в место приложения. */
export const OFFER_PLACE = 'offer_place';

/** Негодная настройка агента — отказ сборки с советом. */
export function checkDeps<U extends Identified>({
  prompt,
  limits,
  sets,
  manifest,
}: AgentModuleDeps<U>): void {
  if (prompt.trim() === '') {
    refuse('пустой prompt — опиши роль и манеру агента');
  }
  for (const field of ['history', 'requests', 'timeoutMs'] as const) {
    const value = limits?.[field];
    if (value === undefined) continue;
    if (!(Number.isInteger(value) && value > 0 && value <= LIMIT_MAX)) {
      refuse(
        `limits.${field} — нужно целое от 1 до ${LIMIT_MAX}, получено ${value}`,
      );
    }
  }
  checkNames(sets);
  checkOperations(manifest.operations.length, sets);
}

/** Иначе приложение соберётся, а агент будет отвечать без данных. */
function checkOperations<U extends Identified>(
  declared: number,
  sets: AgentModuleDeps<U>['sets'],
): void {
  if (declared > 0 && !sets.some(({ name }) => name === 'operations')) {
    refuse(
      'в паспорте есть операции, а набора operations нет: добавь new OperationTools(…) или убери операции',
    );
  }
}

function checkNames<U extends Identified>(
  sets: AgentModuleDeps<U>['sets'],
): void {
  const names = new Set<string>();
  for (const { name } of sets) {
    if (names.has(name)) refuse(`набор ${name} подключён дважды`);
    names.add(name);
  }
  const refusal = toolNameRefusal(
    sets.map((set) => ({ set: set.name, tools: set.tools() })),
  );
  if (refusal === undefined) return;
  const { set, tool, kind } = refusal;
  refuse(
    kind === 'негодное'
      ? `инструмент «${tool}» набора ${set} — нужны латиница, цифры, «_» и «-», до 128 знаков`
      : `имя инструмента ${tool} занято`,
  );
}

export type ToolNameRefusal = {
  readonly set: string;
  readonly tool: string;
  readonly kind: 'занято' | 'негодное' | 'зарезервировано';
};

/**
 * Что не так с именами инструментов: проверяется при сборке и на каждом
 * вопросе — набор вправе менять свой список.
 */
export function toolNameRefusal(
  listed: readonly {
    readonly set: string;
    readonly tools: readonly AgentTool[];
  }[],
): ToolNameRefusal | undefined {
  const taken = new Set<string>();
  for (const { set, tools } of listed) {
    for (const { name: tool } of tools) {
      if (!TOOL_NAME.test(tool)) return { set, tool, kind: 'негодное' };
      if (tool === OFFER_PLACE) {
        return { set, tool, kind: 'зарезервировано' };
      }
      if (taken.has(tool)) return { set, tool, kind: 'занято' };
      taken.add(tool);
    }
  }
  return undefined;
}

function refuse(reason: string): never {
  throw new Error(`createAgentModule: ${reason}`);
}
