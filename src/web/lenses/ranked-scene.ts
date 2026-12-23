import type { RankedBox, RankedOptions } from '../scene/ranked';
import { ranked } from '../scene/ranked';
import type { Band, Role, SceneEdge, SceneNode } from '../scene/scene.types';
import type { MeasureAt } from '../scene/text';

/** Связь взгляда: линия по раскладке, `label` — подпись-фишка на ней. */
export interface RankedEdge
  extends Pick<
    SceneEdge,
    'key' | 'from' | 'to' | 'role' | 'width' | 'soft' | 'quiet'
  > {
  readonly label?: string;
}

const CHIP = { h: 26, pad: 20 };

/** Рамка: её узлы стоят столбцом. */
export interface RankedGroup {
  readonly key: string;
  readonly title: string;
  readonly role: Role;
  readonly members: readonly string[];
}

const FRAME = { head: 34, pad: 14, gap: 14 };

/**
 * Ставит узлы слоями и ведёт между ними линии. Подпись — узел-фишка с ключом
 * связи: занимает своё место, и по ней можно нажать.
 */
export function rankedScene(
  measure: MeasureAt,
  nodes: readonly SceneNode[],
  links: readonly RankedEdge[],
  options: RankedOptions,
  groups: readonly RankedGroup[] = [],
): { nodes: SceneNode[]; edges: SceneEdge[]; bands: Band[] } {
  const chip = (label: string) => ({
    w: Math.ceil(measure(label, 15)) + CHIP.pad,
    h: CHIP.h,
  });
  // Узел без связей слои только раздвинул бы: таким — своя строка внизу.
  const linked = new Set(links.flatMap((l) => [l.from, l.to]));
  const alone = nodes.filter((n) => !linked.has(n.key));
  const frames = groups.map((group) =>
    frameOf(
      group.key,
      nodes.filter((n) => group.members.includes(n.key)),
    ),
  );
  const { at, routes } = ranked(
    boxesOf(
      nodes.filter((n) => linked.has(n.key)),
      groups,
      frames,
    ),
    links.map(({ key, from, to, label }) => ({
      key,
      from,
      to,
      ...(label ? { label: chip(label) } : {}),
    })),
    options,
  );
  const chips: SceneNode[] = [];
  const edges = links.flatMap(({ label, ...link }): SceneEdge[] => {
    const route = routes.get(link.key);
    const [first = [], second] = route?.parts ?? [];
    const line = { ...link, style: 'lane' as const };
    if (!label || !route?.label || !second)
      return [{ ...line, points: first, arrow: true }];
    chips.push({
      key: link.key,
      ...route.label,
      ...chip(label),
      shape: 'chip',
      role: link.role,
      title: label,
      ...(link.soft ? { loose: true } : {}),
    });
    return [
      { ...line, key: `${link.key}:from`, to: link.key, points: first },
      {
        ...line,
        key: `${link.key}:to`,
        from: link.key,
        points: second,
        arrow: true,
      },
    ];
  });
  const placed = nodes
    .filter((n) => linked.has(n.key))
    .map((n) => ({ ...n, ...at.get(n.key) }));
  return {
    nodes: [...placed, ...below(alone, placed, options.gap / 2), ...chips],
    edges,
    bands: groups.flatMap(({ key, title, role }, i): Band[] => {
      const frame = frames[i];
      const center = at.get(key);
      if (!frame || !center) return [];
      const { w, h } = frame;
      const corner = { x: center.x - w / 2, y: center.y - h / 2 };
      return [{ key, ...corner, w, h, title, role, kind: 'box' }];
    }),
  };
}

function frameOf(key: string, nodes: readonly SceneNode[]): RankedBox {
  const w = Math.max(...nodes.map((n) => n.w)) + 2 * FRAME.pad;
  const inner = nodes.reduce((sum, n) => sum + n.h + FRAME.gap, -FRAME.gap);
  const h = FRAME.head + inner + FRAME.pad;
  let y = FRAME.head - h / 2;
  const members = nodes.map((n) => {
    const member = { key: n.key, w: n.w, h: n.h, x: 0, y: y + n.h / 2 };
    y += n.h + FRAME.gap;
    return member;
  });
  return { key, w, h, members };
}

/** Рамка встаёт на место первого своего узла: порядок автора сохраняется. */
function boxesOf(
  nodes: readonly SceneNode[],
  groups: readonly RankedGroup[],
  frames: readonly RankedBox[],
): RankedBox[] {
  const boxes = nodes.map((node): RankedBox => {
    const i = groups.findIndex((g) => g.members.includes(node.key));
    return frames[i] ?? node;
  });
  return [...new Set(boxes)];
}

function below(
  alone: readonly SceneNode[],
  placed: readonly SceneNode[],
  gap: number,
): SceneNode[] {
  const left = Math.min(...placed.map((n) => n.x - n.w / 2));
  const right = Math.max(...placed.map((n) => n.x + n.w / 2));
  const floor = Math.max(...placed.map((n) => n.y + n.h / 2));
  const middle = placed.length > 0 ? (left + right) / 2 : 0;
  const top = placed.length > 0 ? floor + gap : 0;
  let x = middle - alone.reduce((sum, n) => sum + n.w + gap, -gap) / 2;
  return alone.map((n) => {
    const at = { x: x + n.w / 2, y: top + n.h / 2 };
    x += n.w + gap;
    return { ...n, ...at };
  });
}
