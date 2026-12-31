import type { SystemMap } from './system-map.types';

/**
 * Очередь подъёма по зависимостям «кто → от кого»: шаг — те, чьи зависимости
 * подняты раньше; круг целиком попадает в один шаг и называется.
 * @see src/system/system-map.test.ts
 */
export function byDependencies(
  needs: ReadonlyMap<string, ReadonlySet<string>>,
): Pick<SystemMap, 'order' | 'circles'> {
  const reach = new Map(
    [...needs.keys()].map((key) => [key, reachable(needs, key)]),
  );
  /** Круг, в котором стоит приложение: взаимно достижимые */
  const group = (key: string) =>
    [...needs.keys()].filter(
      (other) =>
        other === key ||
        (reach.get(key)?.has(other) && reach.get(other)?.has(key)),
    );
  const level = new Map<string, number>();
  const levelOf = (key: string): number => {
    const known = level.get(key);
    if (known !== undefined) return known;
    const members = group(key);
    const below = members.flatMap((member) =>
      [...(needs.get(member) ?? [])].filter((dep) => !members.includes(dep)),
    );
    const own = Math.max(-1, ...below.map(levelOf)) + 1;
    for (const member of members) level.set(member, own);
    return own;
  };
  const order: string[][] = [];
  const circles = new Map<string, string[]>();
  for (const key of needs.keys()) {
    const step = levelOf(key);
    order[step] = [...(order[step] ?? []), key];
    const members = group(key);
    if (members.length > 1) circles.set(members.join(), members);
  }
  return { order, circles: [...circles.values()] };
}

function reachable(
  needs: ReadonlyMap<string, ReadonlySet<string>>,
  from: string,
): Set<string> {
  const seen = new Set<string>();
  const queue = [...(needs.get(from) ?? [])];
  for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
    if (seen.has(key)) continue;
    seen.add(key);
    queue.push(...(needs.get(key) ?? []));
  }
  return seen;
}
