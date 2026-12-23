/** Раскладки: чистая геометрия, без холста и без знания о графе приложения. */
export interface Box {
  readonly key: string;
  readonly w: number;
  readonly h: number;
}

export interface Placed {
  x: number;
  y: number;
}

export interface Pair {
  readonly from: string;
  readonly to: string;
}

export interface LayeredOptions {
  readonly gapX: number;
  readonly gapY: number;
}

export interface Layered {
  readonly at: Map<string, Placed>;
  readonly columns: ReadonlyMap<
    number,
    { readonly x: number; readonly w: number }
  >;
}

/** Колонки по рангу; порядок в колонке — по среднему соседей, высота — ближе к соседям без наложений. */
export function layered(
  boxes: readonly (Box & { readonly rank: number })[],
  pairs: readonly Pair[],
  { gapX, gapY }: LayeredOptions,
): Layered {
  const ranks = [...new Set(boxes.map((b) => b.rank))].sort((a, b) => a - b);
  const columns = new Map(
    ranks.map((rank) => [rank, boxes.filter((b) => b.rank === rank)]),
  );
  const near = new Map<string, string[]>(boxes.map((b) => [b.key, []]));
  for (const { from, to } of pairs) {
    if (!near.has(from) || !near.has(to)) continue;
    near.get(from)?.push(to);
    near.get(to)?.push(from);
  }
  const at = new Map<string, Placed>();
  const xs = new Map<number, { x: number; w: number }>();
  let x = 0;
  for (const rank of ranks) {
    const column = columns.get(rank) ?? [];
    const w = Math.max(...column.map((b) => b.w));
    xs.set(rank, { x: x + w / 2, w });
    let y = -column.reduce((sum, b) => sum + b.h + gapY, -gapY) / 2;
    for (const b of column) {
      at.set(b.key, { x: x + w / 2, y: y + b.h / 2 });
      y += b.h + gapY;
    }
    x += w + gapX;
  }
  const pull = (
    key: string,
    allowed: (k: string) => boolean,
  ): number | undefined => {
    const ys = (near.get(key) ?? [])
      .filter(allowed)
      .map((k) => at.get(k)?.y ?? 0);
    return ys.length > 0
      ? ys.reduce((a, b) => a + b, 0) / ys.length
      : undefined;
  };
  const rankOf = new Map(boxes.map((b) => [b.key, b.rank]));
  const SWEEPS = 14;
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    const forward = sweep % 2 === 0;
    for (const rank of forward ? ranks : [...ranks].reverse()) {
      const column = columns.get(rank) ?? [];
      const side = (k: string): boolean =>
        forward ? (rankOf.get(k) ?? 0) < rank : (rankOf.get(k) ?? 0) > rank;
      const want = new Map(
        column.map((b) => [
          b.key,
          pull(b.key, side) ??
            pull(b.key, (k) => rankOf.get(k) !== rank) ??
            at.get(b.key)?.y ??
            0,
        ]),
      );
      column.sort((a, b) => (want.get(a.key) ?? 0) - (want.get(b.key) ?? 0));
      spread(
        column.map((b) => ({ size: b.h, want: want.get(b.key) ?? 0 })),
        gapY,
      ).forEach((y, i) => {
        const key = column[i]?.key;
        if (key) at.set(key, { x: xs.get(rank)?.x ?? 0, y });
      });
    }
  }
  return { at, columns: xs };
}

/** Центры отрезков как можно ближе к желаемым, без наложений, порядок сохраняется (слияние соседних блоков). */
export function spread(
  items: readonly { readonly size: number; readonly want: number }[],
  gap: number,
): number[] {
  interface Block {
    offsets: number[];
    sum: number;
    size: number;
  }
  const blocks: Block[] = [];
  const start = (b: Block): number => b.sum / b.offsets.length;
  for (const item of items) {
    // want блока — средний желаемый верх, если снять внутренние смещения.
    let block: Block = {
      offsets: [0],
      sum: item.want - item.size / 2,
      size: item.size,
    };
    for (
      let prev = blocks.at(-1);
      prev && start(prev) + prev.size + gap > start(block);
      prev = blocks.at(-1)
    ) {
      blocks.pop();
      const shift = prev.size + gap;
      block = {
        offsets: [...prev.offsets, ...block.offsets.map((o) => o + shift)],
        sum: prev.sum + block.sum - shift * block.offsets.length,
        size: shift + block.size,
      };
    }
    blocks.push(block);
  }
  return blocks
    .flatMap((b) => b.offsets.map((o) => start(b) + o))
    .map((top, i) => top + (items[i]?.size ?? 0) / 2);
}

/** Длиннейший путь от начал; связи, замыкающие круг, не учитываются. */
export function longestRanks(
  keys: readonly string[],
  pairs: readonly Pair[],
): Map<string, number> {
  const out = new Map<string, string[]>(keys.map((k) => [k, []]));
  for (const { from, to } of pairs)
    if (from !== to && out.has(to)) out.get(from)?.push(to);
  const state = new Map<string, 'open' | 'done'>();
  const order: string[] = [];
  const kept: Pair[] = [];
  const visit = (key: string): void => {
    state.set(key, 'open');
    for (const next of out.get(key) ?? []) {
      if (state.get(next) === 'open') continue;
      kept.push({ from: key, to: next });
      if (!state.has(next)) visit(next);
    }
    state.set(key, 'done');
    order.unshift(key);
  };
  const entered = new Set(
    pairs.filter((p) => p.from !== p.to).map((p) => p.to),
  );
  for (const key of [...keys.filter((k) => !entered.has(k)), ...keys])
    if (!state.has(key)) visit(key);
  const rank = new Map(keys.map((k) => [k, 0]));
  for (const key of order) {
    for (const pair of kept)
      if (pair.from === key)
        rank.set(
          pair.to,
          Math.max(rank.get(pair.to) ?? 0, (rank.get(key) ?? 0) + 1),
        );
  }
  return rank;
}

/** Наименьшее число шагов от начал: у кругов «всё со всем» одна колонка, а не лесенка. */
export function nearestRanks(
  keys: readonly string[],
  pairs: readonly Pair[],
  starts: readonly string[],
): Map<string, number> {
  const rank = new Map(starts.map((k) => [k, 0]));
  const queue = [...starts];
  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    for (const pair of pairs) {
      if (pair.from !== at || rank.has(pair.to)) continue;
      rank.set(pair.to, (rank.get(at) ?? 0) + 1);
      queue.push(pair.to);
    }
  }
  for (const key of keys) if (!rank.has(key)) rank.set(key, 0);
  return rank;
}

/** Делит список на две примерно равные по высоте половины: крупные — первыми, порядок внутри половины прежний. */
export function halves<T>(
  items: readonly T[],
  size: (item: T) => number,
): [T[], T[]] {
  const left = new Set<T>();
  let balance = 0;
  for (const item of [...items].sort((a, b) => size(b) - size(a))) {
    if (balance <= 0) {
      left.add(item);
      balance += size(item);
    } else balance -= size(item);
  }
  return [items.filter((x) => left.has(x)), items.filter((x) => !left.has(x))];
}

/** Порядок на круге: соседи рядом. Перебор обменов, для десятков узлов. */
export function ringOrder(
  keys: readonly string[],
  pairs: readonly Pair[],
): string[] {
  const order = [...keys];
  const cost = (): number => {
    const pos = new Map(order.map((k, i) => [k, i]));
    const n = order.length;
    let sum = 0;
    for (const { from, to } of pairs) {
      const d = Math.abs((pos.get(from) ?? 0) - (pos.get(to) ?? 0));
      sum += Math.min(d, n - d) ** 2;
    }
    return sum;
  };
  let best = cost();
  for (let pass = 0; pass < 6; pass++) {
    let improved = false;
    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < order.length; j++) {
        [order[i], order[j]] = [order[j] as string, order[i] as string];
        const next = cost();
        if (next < best) {
          best = next;
          improved = true;
        } else [order[i], order[j]] = [order[j] as string, order[i] as string];
      }
    }
    if (!improved) break;
  }
  return order;
}

export type Measure = (text: string) => number;

/** Перенос по словам; лишнее — многоточием. */
export function wrap(
  text: string,
  width: number,
  maxLines: number,
  measure: Measure,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  const clip = (s: string): string => {
    let cut = s;
    while (cut.length > 1 && measure(`${cut}…`) > width) cut = cut.slice(0, -1);
    return `${cut.trimEnd()}…`;
  };
  const kept = lines
    .slice(0, maxLines)
    .map((l) => (measure(l) > width ? clip(l) : l));
  const last = kept.at(-1);
  if (lines.length > maxLines && last && !last.endsWith('…'))
    kept[kept.length - 1] = clip(`${last} `);
  return kept;
}
