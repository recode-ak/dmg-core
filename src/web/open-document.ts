import type {
  KindSpec,
  NodeProps,
  WebDocument,
  WebEdge,
  WebNode,
} from './graph/web-graph.types';

/** Пропускает значение своей формы; чужой формы — `undefined`. */
type Pick = (value: unknown) => unknown;

const str: Pick = (value) => (typeof value === 'string' ? value : undefined);
const num: Pick = (value) => (typeof value === 'number' ? value : undefined);
const bool: Pick = (value) => (typeof value === 'boolean' ? value : undefined);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const list =
  (of: Pick): Pick =>
  (value) =>
    Array.isArray(value)
      ? value.map(of).filter((one) => one !== undefined)
      : undefined;

/** Объект с любыми ключами: имена статусов, полей входа */
const record =
  (of: Pick): Pick =>
  (value) =>
    isRecord(value)
      ? Object.fromEntries(
          Object.entries(value).map(([key, one]) => [key, of(one)]),
        )
      : undefined;

/** Объект только из названных полей */
const only =
  (fields: Readonly<Record<string, Pick>>): Pick =>
  (value) => {
    if (!isRecord(value)) return undefined;
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, one]) => {
        const kept = Object.hasOwn(fields, key)
          ? fields[key]?.(one)
          : undefined;
        return kept === undefined ? [] : [[key, kept]];
      }),
    );
  };

const policy: Pick = (value) =>
  only({ label: str, op: str, rules: list(policy) })(value);
const named = only({ name: str, label: str });
const goal = { to: str, outcome: str };
const schema = only({ properties: record(only({ description: str })) });

/**
 * Свойства, которые читает страница графа. Ключи — все из `NodeProps`: новое
 * свойство страницы не соберётся, пока здесь не сказано, идёт ли оно в сеть.
 */
const PROPS: Record<keyof NodeProps, Pick | undefined> = {
  type: str,
  callers: list(str),
  policy,
  schedule: only({
    ...{ kind: str, intervalMs: num, alignUtc: bool, runAtStart: bool },
    ...{ hour: num, minute: num, weekday: num, day: num },
  }),
  statuses: record(only({ label: str })),
  transitions: record(only({ from: list(str), to: str })),
  external: bool,
  // читает сборка карты, а не страница
  ownerApp: undefined,
  stages: list(str),
  outcomes: list(named),
  who: list(named),
  outside: bool,
  next: list(only({ ...goal, when: str })),
  nested: list(
    only({ process: str, outcomes: list(only({ name: str, ...goal })) }),
  ),
  goal: str,
  start: str,
  recipients: only({ from: str }),
  audience: list(str),
  confirm: str,
  confirmDescription: str,
  effect: str,
  hint: str,
  input: schema,
  payload: schema,
  name: str,
  kind: str,
};

const props = only(
  Object.fromEntries(
    Object.entries(PROPS).flatMap(([key, pick]) => (pick ? [[key, pick]] : [])),
  ),
);

/** Пояснение чужой формы — всё равно что пустое. */
const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const kindOf = ({ kind, label, description }: KindSpec): KindSpec => ({
  ...{ kind, label },
  description: text(description),
});

function nodeOf(node: WebNode): WebNode {
  const { id, kind, label, parent } = node;
  return {
    ...{ id, kind, label, description: text(node.description) },
    ...(typeof parent === 'string' ? { parent } : {}),
    props: props(node.props) as NodeProps,
  };
}

const edgeOf = ({ kind, from, to }: WebEdge): WebEdge => ({ kind, from, to });

/**
 * Документ для страницы из сети: перечислены ключи документа, узла,
 * связи и свойств — на всю глубину. Схемы входа и события сюда приходят уже
 * полями (`WebPage`).
 * @see src/web/web-page.test.ts
 */
export function openDocument(doc: WebDocument): WebDocument {
  return {
    open: true,
    app: { name: doc.app.name, version: doc.app.version },
    providers: doc.providers.map(({ name, nodeKinds, edgeKinds }) => ({
      name,
      nodeKinds: nodeKinds.map(kindOf),
      edgeKinds: edgeKinds.map(kindOf),
    })),
    nodes: doc.nodes.map(nodeOf),
    edges: doc.edges.map(edgeOf),
  };
}
