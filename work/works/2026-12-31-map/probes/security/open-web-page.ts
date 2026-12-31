import { join } from 'node:path';
import type { SchemaFields, WebDocument } from './graph/web-graph.types';

/** Начертания шрифта страницы: только те, которыми она пишет. */
const FACES = [
  {
    set: 'cyrillic',
    range: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116',
  },
  {
    set: 'latin',
    range:
      'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  },
];
const WEIGHTS = [400, 700];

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
 * не берёт ничего. Код собирается `Bun.build` в момент вызова.
 * @see src/web/web-page.test.ts
 */
export class WebPage {
  private readonly dir = import.meta.dir;

  constructor(private readonly graph: WebDocument) {}

  async html(): Promise<string> {
    const [page, css, script, faces] = await Promise.all([
      Bun.file(join(this.dir, 'client/page.html')).text(),
      Bun.file(join(this.dir, 'client/style.css')).text(),
      this.script(),
      this.faces(),
    ]);
    const style = `<style>${faces}\n${css}</style>`;
    // «<» внутри данных и кода не должен закрыть тег.
    const data = JSON.stringify(slim(this.graph)).replaceAll('<', '\\u003c');
    const scripts = [
      `<script type="application/json" id="graph">${data}</script>`,
      `<script type="module">${script.replaceAll('</script', '<\\/script')}</script>`,
    ].join('\n');
    // Замена функцией: `$&` в данных — не подстановка.
    return page
      .replace('<!--style-->', () => style)
      .replace('<!--script-->', () => scripts);
  }

  private async script(): Promise<string> {
    const built = await Bun.build({
      entrypoints: [join(this.dir, 'client/main.ts')],
      target: 'browser',
      format: 'esm',
      minify: true,
    });
    const text = await built.outputs[0]?.text();
    if (text === undefined) throw new Error('Код страницы не собрался');
    return text;
  }

  private async faces(): Promise<string> {
    const faces = FACES.flatMap(({ set, range }) =>
      WEIGHTS.map(async (weight) => {
        const name = `fonts/roboto-condensed-${set}-${weight}-normal.woff2`;
        const bytes = await Bun.file(join(this.dir, name)).bytes();
        const data = Buffer.from(bytes).toString('base64');
        return `@font-face{font-family:"Roboto Condensed";font-weight:${weight};src:url(data:font/woff2;base64,${data}) format("woff2");unicode-range:${range}}`;
      }),
    );
    return (await Promise.all(faces)).join('\n');
  }
}

const KEEP=['type','callers','personal','schedule','statuses','transitions','external','ownerApp','stages','outcomes','who','outside','next','nested','goal','start','audience','confirm','confirmDescription','effect','hint','name','kind'];
function policyOf(p: any): any { return { ...(p.op ? { op: p.op } : {}), ...(p.label ? { label: p.label } : {}), ...(p.rules ? { rules: p.rules.map(policyOf) } : {}) }; }
function slim(graph: any): any {
  const kinds = (l: any[]) => l.map(({ kind, label, description }) => ({ kind, label, description }));
  return {
    format: graph.format, app: { name: graph.app.name, version: graph.app.version },
    providers: graph.providers.map((p: any) => ({ name: p.name, nodeKinds: kinds(p.nodeKinds), edgeKinds: kinds(p.edgeKinds) })),
    nodes: graph.nodes.map(({ id, kind, label, description, parent, props }: any) => ({ id, kind, label, description, ...(parent ? { parent } : {}), props: {
      ...Object.fromEntries(Object.entries(props).filter(([k]) => KEEP.includes(k)).map(([k, v]) => [k, withoutSchemas(v)])),
      ...(props.policy ? { policy: policyOf(props.policy) } : {}), ...(props.recipients ? { recipients: { from: props.recipients.from } } : {}),
      ...(props.input ? { input: fields(props.input) } : {}), ...(props.payload ? { payload: fields(props.payload) } : {}) } })),
    edges: graph.edges.map(({ kind, from, to }: any) => ({ kind, from, to })),
  };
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

/**
 * Из схемы — имена полей и описания, у составной — из всех её вариантов. Вход
 * кнопки сообщения — не схема, а соответствие «поле ← поле данных».
 */
function fields(input: unknown): SchemaFields {
  const properties = isSchema(input) ? fieldsOf(input) : mapped(input);
  return { properties };
}

type Fields = NonNullable<SchemaFields['properties']>;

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
