import { expect, test } from 'bun:test';
import { type Ranked, type RankedBox, ranked } from './ranked';

const box = (key: string): RankedBox => ({ key, w: 100, h: 40 });
const link = (from: string, to: string) => ({
  key: `${from}>${to}`,
  from,
  to,
  label: { w: 60, h: 20 },
});
const options = { flow: 'right', gap: 30, rankGap: 80 } as const;

function ends({ routes }: Ranked, key: string) {
  const parts = routes.get(key)?.parts ?? [];
  return { from: parts[0]?.[0], to: parts.at(-1)?.at(-1), parts };
}

test('линия идёт от своего начала к своему концу, даже если это ход назад', () => {
  const laid = ranked(
    ['a', 'b', 'c'].map(box),
    [link('a', 'b'), link('b', 'c'), link('c', 'a'), link('b', 'a')],
    options,
  );
  const x = (key: string) => laid.at.get(key)?.x ?? 0;
  expect(x('a')).toBeLessThan(x('b'));
  expect(x('b')).toBeLessThan(x('c'));
  expect(ends(laid, 'a>b').from?.[0]).toBe(x('a') + 50);
  expect(ends(laid, 'a>b').to?.[0]).toBe(x('b') - 50);
  expect(ends(laid, 'c>a').from?.[0]).toBe(x('c') - 50);
  expect(ends(laid, 'c>a').to?.[0]).toBe(x('a') + 50);
  // Туда и обратно — разные концы на одной грани.
  expect(ends(laid, 'a>b').from?.[1]).not.toBe(ends(laid, 'b>a').to?.[1]);
});

test('линия не ходит вспять и не заходит на чужой узел и чужую подпись', () => {
  const keys = ['a', 'b', 'c', 'd', 'e'];
  const links = [
    link('a', 'b'),
    link('a', 'c'),
    link('b', 'd'),
    link('c', 'd'),
    link('a', 'd'),
    link('d', 'e'),
    link('a', 'e'),
    link('e', 'b'),
  ];
  for (const flow of ['right', 'down'] as const) {
    const laid = ranked(keys.map(box), links, { ...options, flow });
    const along = flow === 'right' ? 0 : 1;
    for (const { key, from, to } of links) {
      const line = ends(laid, key).parts.flat();
      const steps = line
        .slice(1)
        .map((p, i) => Math.sign(p[along] - (line[i]?.[along] ?? 0)));
      expect(new Set(steps.filter((s) => s !== 0)).size).toBe(1);
      const others = [
        ...keys
          .filter((k) => k !== from && k !== to)
          .map((k) => ({ ...laid.at.get(k), w: 100, h: 40 })),
        ...links
          .filter((l) => l.key !== key)
          .map((l) => ({ ...laid.routes.get(l.key)?.label, w: 60, h: 20 })),
      ];
      for (const { x = 0, y = 0, w, h } of others)
        for (const p of line)
          expect(
            Math.abs(p[0] - x) < w / 2 - 1 && Math.abs(p[1] - y) < h / 2 - 1,
          ).toBe(false);
    }
  }
});

test('узлы рамки стоят внутри неё, линия приходит к самому узлу', () => {
  const frame: RankedBox = {
    key: 'frame',
    w: 120,
    h: 120,
    members: [
      { key: 'b', w: 100, h: 40, x: 0, y: -30 },
      { key: 'c', w: 100, h: 40, x: 0, y: 30 },
    ],
  };
  const laid = ranked(
    [box('a'), frame],
    [link('a', 'c'), link('a', 'b')],
    options,
  );
  for (const key of ['b', 'c']) {
    const at = laid.at.get(key);
    expect(ends(laid, `a>${key}`).to).toEqual([(at?.x ?? 0) - 50, at?.y ?? 0]);
  }
});
