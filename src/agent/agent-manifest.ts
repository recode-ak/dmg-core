import type { AnyUseCaseDef } from '#core/domain/contracts/use-case-def';
import { SchemaMark } from '#core/kernel/schema/schema-mark';
import {
  childSchemas,
  isMarked,
  type Node,
} from '#core/kernel/schema/schema-nodes';
import { AgentModuleDef } from './agent.module';

/** Операция, которую можно открыть агенту: только чтение. */
export type AgentOperation = AnyUseCaseDef & { readonly type: 'query' };

export type AgentManifestSpec = {
  readonly operations: readonly AgentOperation[];
  /** Места приложения, куда ведёт ответ: ключ → слова для модели. */
  readonly places?: Readonly<Record<string, string>>;
};

type PlacesOf<S extends AgentManifestSpec> =
  S['places'] extends Readonly<Record<string, string>>
    ? S['places']
    : Readonly<Record<never, string>>;

/** Любое описание агента — то, что из него читают поставщик графа и сборка. */
export type AnyAgentManifest = {
  readonly operations: readonly AgentOperation[];
  readonly places: Readonly<Record<string, string>>;
};

/** `F.secret` несёт и метку `sensitive`. */
const SENSITIVE = new SchemaMark('sensitive');

/**
 * Виды, пропускающие значение, которого схема не называет. Неразбираемые
 * (`lazy`, `intersect`, `map`, `set`) сюда не входят: их маска скрывает целиком.
 */
const OPEN = new Set([
  'any',
  'unknown',
  'loose_object',
  'loose_tuple',
  'custom',
  'instance',
]);

/** Есть ли в схеме открытый вид не под меткой. */
function isOpen(node: Node): boolean {
  if (isMarked(node, 'sensitive')) return false;
  // У `pipe` вид называет его первая схема — она среди дочерних.
  if (node.pipe === undefined && OPEN.has(node.type)) return true;
  return childSchemas(node)?.some(isOpen) ?? false;
}

const PLACE_KEY = /^[a-z][a-zA-Z0-9]*$/;

/**
 * Что открыто агенту приложения. Негодное описание не создаётся (`AGT-01`):
 * агент читает чужими словами, поэтому команды, личное и то, что нечем скрыть,
 * ему не открываются.
 * @see src/agent/agent-manifest.test.ts
 */
export class AgentManifest<
  const S extends AgentManifestSpec = AgentManifestSpec,
> {
  readonly operations: S['operations'];
  readonly places: PlacesOf<S>;

  private constructor(spec: S) {
    // Копии: дополнить проверенное описание через объект продукта нельзя.
    this.operations = [...spec.operations];
    // Не заданы — объект без ключей, как и тип.
    this.places = { ...spec.places } as PlacesOf<S>;
  }

  /** Отказ — по первой негодной операции, затем по местам. */
  static define<const S extends AgentManifestSpec>(spec: S): AgentManifest<S> {
    spec.operations.forEach((operation, i) => {
      const reason = AgentManifest.refusal(
        operation,
        spec.operations.indexOf(operation) !== i,
      );
      if (reason !== undefined) {
        throw new Error(`AGT-01: операция ${operation.name} — ${reason}`);
      }
    });
    for (const [key, words] of Object.entries(spec.places ?? {})) {
      AgentManifest.checkPlace(key, words);
    }
    return new AgentManifest(spec);
  }

  private static refusal(
    operation: AnyUseCaseDef,
    repeated: boolean,
  ): string | undefined {
    const own: readonly AnyUseCaseDef[] = AgentModuleDef.useCases;
    if (own.includes(operation)) return 'своя операция агента';
    if (operation.type !== 'query') return 'команда, а агент только читает';
    if (operation.personal) {
      return 'только лично (personal), агенту её не открыть';
    }
    if (!operation.callers.includes('user')) {
      return 'закрыта человеку: нет user в callers';
    }
    if (SENSITIVE.reshaped(operation.output)) {
      return 'в ответе метка sensitive или secret под преобразованием, скрыть нечем: пометь преобразованное целиком или убери преобразование';
    }
    if (isOpen(operation.output as Node)) {
      return 'в ответе открытая схема (looseObject, any, unknown): что в ней, неизвестно, скрыть нечем — опиши поля или пометь её F.sensitive';
    }
    return repeated ? 'названа дважды' : undefined;
  }

  private static checkPlace(key: string, words: string): void {
    if (!PLACE_KEY.test(key)) {
      throw new Error(
        `AgentManifest: ключ места «${key}» — латиница и цифры, первая буква строчная`,
      );
    }
    if (words.trim() === '') {
      throw new Error(`AgentManifest: место ${key} без слов для модели`);
    }
  }
}
