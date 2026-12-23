import type { Role } from '../scene/scene.types';
import type { View } from './lens.types';

/** Цвета и что они значат, если взгляд не говорит другого. */
const MEANING: readonly (readonly [Role, string])[] = [
  ['person', 'делает человек'],
  ['program', 'программа сама'],
  ['event', 'событие'],
  ['message', 'сообщение'],
  ['data', 'данные'],
];

/** Легенда рисунка: только его цвета и с тем смыслом, который у них здесь. */
export function legendOf({ scene, legend }: View): [Role, string][] {
  const seen = new Set<Role>([
    ...scene.nodes.flatMap((n) => [
      n.role,
      ...(n.ring ?? []).map((r) => r.role),
    ]),
    ...scene.edges.map((e) => e.role),
  ]);
  return MEANING.filter(([role]) => seen.has(role)).map(([role, words]) => [
    role,
    legend?.[role] ?? words,
  ]);
}
