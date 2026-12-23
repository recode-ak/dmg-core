import { type Audience, NO_AUDIENCE } from '../graph/audiences';
import type { WebNode } from '../graph/web-graph.types';
import type { Band, Scene, SceneEdge, SceneNode } from '../scene/scene.types';
import type { LensContext } from './lens.types';
import { card } from './lens-kit';
import { count } from './words';

const CENTER = 176;
const SIDE = 270;
const AWAY = CENTER / 2 + 64 + SIDE / 2;
const GAP = 4;
const ROW_GAP = 18;

export function recipientKey(a: Audience): string {
  return `who:${a.key}`;
}

/** Получатели — столбцом в середине, у каждого по бокам его сообщения. */
export function recipientsScene(
  ctx: LensContext,
  people: readonly Audience[],
  subOf: (note: WebNode) => string | undefined,
): Scene {
  const nodes: SceneNode[] = [];
  const edges: SceneEdge[] = [];
  const placed = new Set<string>();
  let y = 0;
  for (const who of people) {
    const key = recipientKey(who);
    const center: SceneNode = {
      key,
      x: 0,
      y: 0,
      w: CENTER,
      h: 50,
      shape: 'card',
      role: 'plain',
      glyph: who.key === NO_AUDIENCE ? 'dot' : 'person',
      title: who.label,
      sub: count(
        who.notifications.length,
        'сообщение',
        'сообщения',
        'сообщений',
      ),
      main: true,
    };
    const heights = [0, 0];
    // Сообщение нескольким людям стоит у первого, к остальным идёт линия.
    for (const note of who.notifications.filter((n) => !placed.has(n.id))) {
      placed.add(note.id);
      const side = (heights[0] ?? 0) <= (heights[1] ?? 0) ? 0 : 1;
      const box = card(ctx, note, { w: SIDE, sub: subOf(note), dense: true });
      box.x = side === 0 ? -AWAY : AWAY;
      box.y = y + (heights[side] ?? 0) + box.h / 2;
      heights[side] = (heights[side] ?? 0) + box.h + GAP;
      nodes.push(box);
    }
    const h = Math.max(center.h, ...heights.map((x) => x - GAP));
    center.y = y + h / 2;
    nodes.push(center);
    for (const note of who.notifications)
      edges.push({
        key: `${note.id}>${key}`,
        from: note.id,
        to: key,
        role: 'message',
        style: 'side',
        quiet: true,
        width: 1.5,
      });
    y += h + ROW_GAP;
  }
  const head = (key: string, x: number, w: number, title: string): Band => ({
    key: `head:${key}`,
    kind: 'head',
    x: x - w / 2,
    y: -40,
    w,
    h: 24,
    title,
  });
  return {
    nodes,
    edges,
    bands: [
      head('left', -AWAY, SIDE, 'Что и когда приходит'),
      head('who', 0, CENTER, 'Кому — по описанию'),
      head('right', AWAY, SIDE, 'Что и когда приходит'),
    ],
    trace: 'near',
  };
}
