import type { Identified } from '#core/kernel/caller/caller';
import type { AgentTool } from './agent-model';
import type { AgentModuleDeps } from './create-agent-module';

const TOOL_NAME = /^[A-Za-z0-9_-]{1,128}$/;

/** Свой инструмент пакета: кнопка в место приложения. */
export const OFFER_PLACE = 'offer_place';

/** Свой инструмент пакета: следующая часть длинного ответа. */
export const READ_MORE = 'read_more';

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
  for (const field of ['perMonth', 'perDay', 'history'] as const) {
    const value = limits[field];
    if (value === undefined && field !== 'perMonth') continue;
    if (!(Number.isInteger(value) && Number(value) > 0)) {
      refuse(`limits.${field} — нужно целое больше нуля, получено ${value}`);
    }
  }
  checkTimeZone(limits.timeZone);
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

function checkTimeZone(timeZone: string): void {
  try {
    new Intl.DateTimeFormat('ru-RU', { timeZone });
  } catch {
    refuse(`limits.timeZone «${timeZone}» — такого часового пояса нет`);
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
      if (tool === OFFER_PLACE || tool === READ_MORE) {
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
