import type { AnyAgentManifest } from '#core/agent/agent-manifest';
import type { ApiApp } from '#core/app/api-app/api-app';
import { RecordMask } from '#core/app/oplog/record-mask';
import type { AnyAppDef } from '#core/domain/contracts/app-def';
import type { AnyUseCaseDef } from '#core/domain/contracts/use-case-def';
import type { Identified } from '#core/kernel/caller/caller';
import { ErrorText } from '#core/kernel/errors/error-text';
import { isMoment } from '#core/kernel/fields/fields';
import { type JsonSchema, toJsonSchema } from '#core/kernel/schema/json-schema';
import { childSchemas, type Node } from '#core/kernel/schema/schema-nodes';
import { SensitiveMask } from '#core/kernel/schema/sensitive-mask';
import type { AgentTool } from './agent-model';
import { MomentWords } from './moment-words';
import type { ToolCall, ToolResult, ToolSet } from './tool-set';

export type OperationToolsDeps<U extends Identified = Identified> = {
  readonly app: AnyAppDef;
  readonly manifest: AnyAgentManifest;
  /** Функция: `ApiApp` собирается после модуля агента. */
  readonly api: () => Pick<ApiApp<U>, 'dispatchByName'>;
};

const MASK = new SensitiveMask();

/** Ключи схемы, что модели не нужны: метки, подсказки и названия для людей. */
const DROPPED = new Set([
  '$schema',
  'sensitive',
  'secret',
  'service',
  'title',
  'hint',
]);
/** Под этими ключами — значения, а не схемы. */
const VALUES = new Set(['default', 'const', 'enum', 'examples', 'required']);

type Operation = {
  readonly module: string;
  readonly def: AnyUseCaseDef;
  readonly tool: AgentTool;
};

/**
 * Набор `operations`: чтения приложения из `AgentManifest` с правами
 * спросившего. Открыт всегда — права у операций свои. Негодное описание —
 * исключение сборки.
 * @see src/agent/app/operation-tools.test.ts
 */
export class OperationTools<U extends Identified = Identified>
  implements ToolSet<U>
{
  readonly name = 'operations';
  private readonly operations = new Map<string, Operation>();
  private readonly api: OperationToolsDeps<U>['api'];

  constructor({ app, manifest, api }: OperationToolsDeps<U>) {
    this.api = api;
    for (const def of manifest.operations) {
      const module = app.modules.find((m) => m.useCases.includes(def));
      if (module === undefined) {
        refuse(`операции ${def.name} нет в приложении ${app.name}`);
      }
      const name = `${module.name}__${def.name}`;
      this.operations.set(name, {
        module: module.name,
        def,
        tool: {
          name,
          description: `${def.label}. ${def.description}`,
          input: inputOf(def),
        },
      });
    }
  }

  open(): boolean {
    return true;
  }

  tools(): readonly AgentTool[] {
    return [...this.operations.values()].map(({ tool }) => tool);
  }

  /**
   * Успех — ответ под маской выхода, моменты — словами в поясе спросившего;
   * отказ операции — её слова.
   */
  async call({
    tool,
    input,
    caller,
    trace,
    timeZone,
  }: ToolCall<U>): Promise<ToolResult> {
    const operation = this.operations.get(tool);
    if (operation === undefined) {
      return { text: 'Такого инструмента нет.', refused: true };
    }
    const { module, def } = operation;
    const res = await this.api().dispatchByName(
      module,
      // Вход выбрала модель: операция разберёт его своей схемой.
      { uc: def.name, input: input as never },
      caller,
      trace,
    );
    if (!res.ok) {
      // Слова берутся из payload: помеченное в нём сначала скрывается.
      const error = RecordMask.of(def).error(res.error);
      return { text: ErrorText.of(error).toString(), refused: true };
    }
    if (res.value === undefined) return { text: 'null' };
    // Слова — до маски: после неё ветку `variant` не выбрать.
    const worded = new MomentWords(timeZone).apply(def.output, res.value);
    return { text: JSON.stringify(MASK.apply(def.output, worded)) };
  }
}

/** JSON Schema входа для модели; вход — только объект и без моментов. */
function inputOf(def: AnyUseCaseDef): JsonSchema {
  if (deep(def.input as Node, isMoment)) {
    refuse(
      `операция ${def.name} — во входе момент времени, модель его не сосчитает: возьми F.day`,
    );
  }
  if (deep(def.input as Node, ({ type }) => type === 'lazy')) {
    refuse(
      `операция ${def.name} — во входе вид lazy не разбирается: момент времени в нём не виден`,
    );
  }
  let schema: JsonSchema;
  try {
    schema = toJsonSchema(def.input);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    refuse(
      `операция ${def.name} — вход не переводится в JSON Schema: ${reason}`,
    );
  }
  if (schema.type !== 'object') {
    refuse(
      `операция ${def.name} — вход не объект, модель такой инструмент не примет`,
    );
  }
  return stripped(schema) as JsonSchema;
}

/** Есть ли в схеме на любой глубине узел с таким признаком. */
function deep(node: Node, matches: (node: Node) => boolean): boolean {
  if (matches(node)) return true;
  // `intersect` обход схем не разбирает, а ветки у него — те же `options`.
  const children =
    childSchemas(node) ?? (node.options as readonly Node[] | undefined);
  return children?.some((child) => deep(child, matches)) ?? false;
}

/** Схема без `DROPPED` на любой глубине; имена полей и значения целы. */
function stripped(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripped);
  if (typeof node !== 'object' || node === null) return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([key]) => !DROPPED.has(key))
      .map(([key, value]) => {
        if (VALUES.has(key)) return [key, value];
        // Под `properties` — имена полей, а не ключи схемы.
        if (key !== 'properties') return [key, stripped(value)];
        const named = Object.entries(value as object);
        return [
          key,
          Object.fromEntries(named.map(([n, s]) => [n, stripped(s)])),
        ];
      }),
  );
}

function refuse(reason: string): never {
  throw new Error(`OperationTools: ${reason}`);
}
