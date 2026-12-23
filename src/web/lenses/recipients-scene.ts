import { type Audience, NO_AUDIENCE } from '../graph/audiences';
import type { WebNode } from '../graph/web-graph.types';
import type { Scene, SceneEdge, SceneNode } from '../scene/scene.types';
import type { LensContext } from './lens.types';
import { card } from './lens-kit';
import { count } from './words';

const WIDTH = 262;
/** Отступ сообщений под получателем: в нём идёт ствол. */
const INDENT = 26;
const COLUMN_GAP = 30;
const GAP = 5;
const BLOCK_GAP = 22;
/** Пропорции холста: от 1,5 на ноутбуке до 1,75 на большом экране. */
const ASPECT = 1.6;

export function recipientKey(a: Audience): string {
  return `who:${a.key}`;
}

interface Block {
  readonly nodes: readonly SceneNode[];
  readonly edges: readonly SceneEdge[];
  readonly h: number;
}

/** Получатель и под ним его сообщения; группы встают в столько столбцов, чтобы занять холст. */
export function recipientsScene(
  ctx: LensContext,
  people: readonly Audience[],
  subOf: (note: WebNode) => string | undefined,
): Scene {
  const seen = new Set<string>();
  const blocks = people.map((who) => blockOf(ctx, who, subOf, seen));
  const best = Array.from({ length: Math.max(1, blocks.length) }, (_, i) =>
    columnsOf(blocks, i + 1),
  )
    .map((columns) => {
      const w = columns.length * (WIDTH + COLUMN_GAP) - COLUMN_GAP;
      const h = Math.max(1, ...columns.map(heightOf));
      return { columns, size: Math.max(w / ASPECT, h) };
    })
    .reduce((a, b) => (b.size < a.size ? b : a));
  for (const [i, column] of best.columns.entries()) {
    let y = 0;
    for (const block of column) {
      shift(block, i * (WIDTH + COLUMN_GAP), y);
      y += block.h + BLOCK_GAP;
    }
  }
  return {
    nodes: blocks.flatMap((b) => b.nodes),
    edges: blocks.flatMap((b) => trunk(b)),
    bands: [],
    trace: 'near',
  };
}

function blockOf(
  ctx: LensContext,
  who: Audience,
  subOf: (note: WebNode) => string | undefined,
  seen: Set<string>,
): Block {
  const key = recipientKey(who);
  const n = who.notifications.length;
  const head: SceneNode = {
    key,
    x: WIDTH / 2,
    y: 23,
    w: WIDTH,
    h: 46,
    shape: 'card',
    role: 'plain',
    glyph: who.key === NO_AUDIENCE ? 'dot' : 'person',
    title: `${who.label} · ${count(n, 'сообщение', 'сообщения', 'сообщений')}`,
    main: true,
  };
  const nodes: SceneNode[] = [head];
  const edges: SceneEdge[] = [];
  let y = head.h + GAP + 3;
  for (const note of who.notifications) {
    // Сообщение нескольким людям стоит у каждого; ключ узла — у первого.
    const own = seen.has(note.id) ? `${note.id}@${who.key}` : note.id;
    seen.add(note.id);
    const w = WIDTH - INDENT;
    const box = card(ctx, note, { w, key: own, sub: subOf(note), dense: true });
    box.x = INDENT + w / 2;
    box.y = y + box.h / 2;
    y += box.h + GAP;
    nodes.push(box);
    edges.push({
      key: `${own}>${key}`,
      from: own,
      to: key,
      role: 'message',
      style: 'lane',
      width: 1.6,
    });
  }
  return { nodes, edges, h: y - GAP };
}

/** Крупные группы первыми, каждая — в самый короткий столбец. */
function columnsOf(blocks: readonly Block[], n: number): Block[][] {
  const columns = Array.from({ length: n }, (): Block[] => []);
  for (const block of [...blocks].sort((a, b) => b.h - a.h)) {
    const shortest = columns.reduce((a, b) =>
      heightOf(b) < heightOf(a) ? b : a,
    );
    shortest.push(block);
  }
  return columns;
}

function heightOf(column: readonly Block[]): number {
  return column.reduce((sum, b) => sum + b.h + BLOCK_GAP, -BLOCK_GAP);
}

function shift({ nodes }: Block, x: number, y: number): void {
  for (const node of nodes) {
    node.x += x;
    node.y += y;
  }
}

/** Ствол под получателем: от сообщения влево и вверх. */
function trunk({ nodes, edges }: Block): SceneEdge[] {
  const [head, ...notes] = nodes;
  if (!head) return [];
  const x = head.x - head.w / 2 + INDENT / 2;
  return edges.flatMap((edge, i) => {
    const note = notes[i];
    return note
      ? [
          {
            ...edge,
            points: [
              [note.x - note.w / 2, note.y],
              [x, note.y],
              [x, head.y + head.h / 2],
            ],
          },
        ]
      : [];
  });
}
