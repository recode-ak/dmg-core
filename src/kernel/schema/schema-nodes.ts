import type * as v from 'valibot';

/**
 * Разбор узлов схемы valibot для обхода меток (`SchemaMark`): вид схемы,
 * дочерние схемы и метка `metadata.<ключ>`. Вход пакета не отдаёт — нужен
 * обходу метки и маске лога.
 */

/**
 * Ключ метки: `sensitive` — персональные данные (D-86), `secret` — секрет
 * (D-116), `service` — служебное поле, ничего не скрывает (D-125).
 */
export type MarkKey = 'sensitive' | 'secret' | 'service';

/** Схема valibot в обходе: вид и дочерние схемы читаются по `type`. */
export type Node = v.GenericSchema & Readonly<Record<string, unknown>>;

/** Виды объектной схемы. */
export const OBJECTS = new Set([
  'object',
  'loose_object',
  'strict_object',
  'object_with_rest',
]);

const WRAPPERS = new Set([
  'optional',
  'nullable',
  'nullish',
  'exact_optional',
  'undefinedable',
  'non_optional',
  'non_nullable',
  'non_nullish',
]);

/** Виды кортежа. */
export const TUPLES = new Set([
  'tuple',
  'loose_tuple',
  'strict_tuple',
  'tuple_with_rest',
]);

/** Пометка `F.<ключ>`: `metadata.<ключ>` в любом элементе `pipe`. */
export function isMarked(node: Node, key: MarkKey): boolean {
  const pipe = node.pipe as readonly Node[] | undefined;
  if (pipe === undefined) return false;
  return pipe.some(
    (item) =>
      item.type === 'metadata' &&
      (item.metadata as Record<string, unknown> | undefined)?.[key] === true,
  );
}

/**
 * Объект под обёртками; помечен целиком или не объект — `undefined`. Метка
 * в хвостовой схеме `pipe` (`contains`) — тоже: поле — лист, закрытый целиком.
 */
export function objectNode(
  schema: Node,
  key: MarkKey,
  contains: (node: Node) => boolean,
): Node | undefined {
  let node = schema;
  for (;;) {
    if (isMarked(node, key)) return undefined;
    const pipe = node.pipe as readonly Node[] | undefined;
    if (pipe?.slice(1).some((i) => i.kind === 'schema' && contains(i))) {
      return undefined;
    }
    if (OBJECTS.has(node.type)) return node;
    const inner = unwrapped(node);
    if (inner === undefined) return undefined;
    node = inner;
  }
}

/** Схема под обёрткой (`pipe`, `optional`…); не обёртка — `undefined`. */
export function unwrapped(node: Node): Node | undefined {
  const pipe = node.pipe as readonly Node[] | undefined;
  if (pipe !== undefined) return pipe[0];
  if (WRAPPERS.has(node.type)) return node.wrapped as Node;
  return undefined;
}

/**
 * Дочерние схемы известного вида; лист — пусто. `undefined` — вид с
 * дочерними схемами, которые обход не разбирает (`lazy`, `intersect`…).
 */
export function childSchemas(node: Node): readonly Node[] | undefined {
  // У `pipe` — все схемы, не только первая: метка в схеме хвоста после
  // `transform` иначе пропадает (fail-closed).
  const pipe = node.pipe as readonly Node[] | undefined;
  if (pipe !== undefined) return pipe.filter((item) => item.kind === 'schema');
  const inner = unwrapped(node);
  if (inner !== undefined) return [inner];
  const { type } = node;
  if (OBJECTS.has(type)) {
    const fields = Object.values(node.entries as Record<string, Node>);
    return node.rest === undefined ? fields : [...fields, node.rest as Node];
  }
  if (type === 'array') return [node.item as Node];
  if (TUPLES.has(type)) {
    const items = node.items as readonly Node[];
    return node.rest === undefined ? items : [...items, node.rest as Node];
  }
  // Ключ `record` — тоже значение: метка в схеме ключа скрывает ключи.
  if (type === 'record') return [node.key as Node, node.value as Node];
  if (type === 'variant' || type === 'union') {
    return node.options as readonly Node[];
  }
  return hasNestedSchemas(node) ? undefined : [];
}

/** Преобразования, после которых значение той же формы. */
const SAME_SHAPE = new Set(['brand', 'flavor', 'readonly']);

/** Меняет ли элемент `pipe` само значение. */
export function reshaping(item: Node): boolean {
  return (
    (item.kind as string) === 'transformation' && !SAME_SHAPE.has(item.type)
  );
}

/** Есть ли такое преобразование в схеме; неразбираемый вид — да. */
export function reshapes(node: Node): boolean {
  const pipe = node.pipe as readonly Node[] | undefined;
  if (pipe?.some(reshaping)) return true;
  const children = childSchemas(node);
  return children === undefined || children.some(reshapes);
}

const TRANSFORMS = new WeakMap<object, boolean>();

/**
 * Есть ли преобразование в схеме или её поддереве — форма выхода может
 * отличаться от входа; неразбираемый вид — да.
 */
export function transforms(node: Node): boolean {
  const known = TRANSFORMS.get(node);
  if (known !== undefined) return known;
  const pipe = node.pipe as readonly Node[] | undefined;
  const children = childSchemas(node);
  const found =
    (pipe?.some((item) => (item.kind as string) === 'transformation') ??
      false) ||
    children === undefined ||
    children.some(transforms);
  TRANSFORMS.set(node, found);
  return found;
}

/** Есть ли у схемы неизвестного вида вложенные схемы или геттер схемы. */
function hasNestedSchemas(node: Node): boolean {
  return Object.entries(node).some(
    ([key, value]) =>
      key !== '~standard' &&
      (key === 'getter' ||
        isSchema(value) ||
        (Array.isArray(value) && value.some(isSchema))),
  );
}

function isSchema(value: unknown): boolean {
  return isPlainObject(value) && value.kind === 'schema';
}

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
