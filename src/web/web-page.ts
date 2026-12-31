import { join } from 'node:path';
import { NODE } from './graph/kinds';
import type {
  SchemaFields,
  WebDocument,
  WebNode,
} from './graph/web-graph.types';
import { openDocument } from './open-document';
import { PageFile } from './page-file';

/** Схемы и примеры данных: странице они не нужны, а весят больше остального. */
const HEAVY = [
  'output',
  'state',
  'data',
  'params',
  'examples',
  'given',
  'take',
];

/**
 * Страница графа одним HTML-файлом: данные, код, стили и шрифт внутри, из сети
 * не берёт ничего.
 * @see src/web/web-page.test.ts
 */
export class WebPage {
  /** `open` — страница для сети: в ней только названное */
  constructor(
    private readonly graph: WebDocument,
    private readonly options: { readonly open?: boolean } = {},
  ) {}

  async html(): Promise<string> {
    const client = join(import.meta.dir, 'client');
    const light = slim(this.graph);
    return new PageFile({
      page: join(client, 'page.html'),
      styles: [join(client, 'style.css')],
      entry: join(client, 'main.ts'),
      dataId: 'graph',
    }).html(this.options.open ? openDocument(light) : light);
  }
}

/** Документ без того, что страница не читает. */
function slim(graph: WebDocument): WebDocument {
  const nodes = graph.nodes.map((node) => {
    const { input, payload, ...rest } = node.props;
    const light = Object.entries(rest).filter(
      ([name]) => !HEAVY.includes(name),
    );
    return {
      ...node,
      props: {
        ...Object.fromEntries(light.map(([k, v]) => [k, withoutSchemas(v)])),
        ...(input ? { input: { properties: inputOf(node) } } : {}),
        ...(payload ? { payload: { properties: fieldsOf(payload) } } : {}),
      },
    };
  });
  return { ...graph, nodes };
}

/** Схемы лежат и в глубине: у выходов экрана, его сообщений и локальных дел. */
function withoutSchemas(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSchemas);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, inner]) => !isSchema(inner))
      .map(([name, inner]) => [name, withoutSchemas(inner)]),
  );
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Составная схема: поля лежат в вариантах, а не в `properties`. */
const UNIONS = ['oneOf', 'anyOf', 'allOf'];

function isSchema(value: unknown): boolean {
  return (
    isRecord(value) &&
    ('$schema' in value ||
      isRecord(value.properties) ||
      UNIONS.some((name) => Array.isArray(value[name])))
  );
}

type Fields = NonNullable<SchemaFields['properties']>;

/** Вход кнопки сообщения — не схема, а соответствие «поле ← поле данных». */
function inputOf({ kind, props: { input } }: WebNode): Fields {
  return kind === NODE.notificationAction && !isSchema(input)
    ? mapped(input)
    : fieldsOf(input);
}

/** Из схемы — имена полей и описания, у составной — из всех её вариантов. */
function fieldsOf(schema: unknown): Fields {
  if (!isRecord(schema)) return {};
  const variants = UNIONS.flatMap((name) => {
    const list = schema[name];
    return Array.isArray(list) ? list.map(fieldsOf) : [];
  });
  const own = isRecord(schema.properties) ? schema.properties : {};
  const named = Object.entries(own).map(([name, field]) => {
    const about = isRecord(field) ? field.description : undefined;
    return [name, typeof about === 'string' ? { description: about } : {}];
  });
  return Object.assign({}, ...variants, Object.fromEntries(named));
}

function mapped(input: unknown): Fields {
  if (!isRecord(input)) return {};
  const pairs = Object.entries(input).flatMap(([name, from]) =>
    typeof from === 'string'
      ? [[name, { description: `из поля «${from}»` }]]
      : [],
  );
  return Object.fromEntries(pairs);
}
