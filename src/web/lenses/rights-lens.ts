import {
  ANYONE,
  EVEN_GUEST,
  NO_RULE,
  type Permission,
  permissions,
} from '../graph/permissions';
import type { WebGraph } from '../graph/web-graph';
import { ringOrder, spread } from '../scene/layout';
import type {
  Band,
  Brief,
  BriefSection,
  Point,
  SceneEdge,
  SceneNode,
} from '../scene/scene.types';
import { heightFor } from '../scene/text';
import type { Lens, LensContext } from './lens.types';
import { card, item, section } from './lens-kit';
import { count } from './words';

/** Половина ширины столбца ролей и просвет до рамок, где идут линии. */
const ROLE_W = 214;
const GUTTER = 104;
const CARD_W = 192;
const ROW_GAP = 5;
const PAD = 10;
/** Просвет между столбцами карточек: в нём ствол, от которого идут ветки. */
const STEM = 24;
const BOX_GAP = 10;
const ROLE_GAP = 14;

/** Рамка действий с общим правилом: размеры считаются от своего верха и внутреннего края. */
interface Block {
  readonly permission: Permission;
  readonly h: number;
  /** Ставит узлы: `side` — −1 слева от ролей, 1 справа; `y` — середина. */
  place(side: number, y: number): Placement;
}

interface Placement {
  readonly nodes: SceneNode[];
  readonly edges: SceneEdge[];
  readonly bands: Band[];
}

const roleKey = (role: string): string => `role:${role}`;
const termsKey = (p: Permission): string => `terms:${p.key}`;

export const rightsLens: Lens = {
  id: 'rights',
  tab: 'Кому что можно',
  question: 'Кому что разрешено',
  more: true,
  available: (g) => permissions(g).length > 0,
  detail: (g, key) => roleBrief(g, key) ?? termsBrief(g, key),
  build(ctx) {
    const all = permissions(ctx.g);
    const roles = roleOrder(all);
    const people = roles.map((role): SceneNode => {
      const base = {
        key: roleKey(role),
        x: 0,
        y: 0,
        w: ROLE_W,
        shape: 'card' as const,
        role: role === NO_RULE ? ('plain' as const) : ('person' as const),
        glyph: 'person' as const,
        title: role,
        sub: actionCount(ruledBy(all, role)),
        main: true,
      };
      return { ...base, h: heightFor(base, ctx.measure, 52) };
    });
    const blocks = all.map((p) => blockOf(ctx, p));
    const placed = settle(people, blocks);
    return {
      scene: {
        nodes: [...people, ...placed.flatMap((p) => p.nodes)],
        edges: placed.flatMap((p) => p.edges),
        bands: placed.flatMap((p) => p.bands),
        trace: 'near',
      },
      brief: {
        lead: `${count(roles.length, 'роль', 'роли', 'ролей')} в середине, по краям — что каждой разрешено. Нажми на роль, чтобы увидеть только её действия.`,
        sections: roles.flatMap((role) => roleSection(all, role)),
        caveats: CAVEATS,
      },
    };
  },
};

const CAVEATS = [
  'Роль — подпись правила допуска из графа. Как программа узнаёт, что человек — именно он, граф не хранит.',
  'Здесь только действия, которые что-то меняют и доступны человеку. Права на просмотр не показаны.',
  'Правило разрешает действие, но не обещает: программа может отказать и по другой причине.',
];

function ruledBy(all: readonly Permission[], role: string): Permission[] {
  return all.filter((p) => p.roles.includes(role));
}

function actionCount(all: readonly Permission[]): string {
  const n = all.reduce((sum, p) => sum + p.operations.length, 0);
  return count(n, 'действие', 'действия', 'действий');
}

function roleSection(all: readonly Permission[], role: string): BriefSection[] {
  const items = ruledBy(all, role).flatMap((p) =>
    p.operations.map((op) => item(op, together(p, role))),
  );
  return section(role, items, 'person').map((s) => ({
    ...s,
    key: roleKey(role),
  }));
}

/** Что можно одной роли. */
function roleBrief(g: WebGraph, key: string): Brief | undefined {
  const all = permissions(g);
  const role = all.flatMap((p) => p.roles).find((r) => roleKey(r) === key);
  if (role === undefined) return undefined;
  const own = ruledBy(all, role);
  const alone = own.filter((p) => p.mode === 'one');
  return {
    lead: `«${role}» — ${actionCount(own)}. ${sharing(role, own, alone)}`,
    sections: roleSection(all, role),
    caveats: CAVEATS,
  };
}

/** Делит ли роль свои действия с другими. */
function sharing(
  role: string,
  own: readonly Permission[],
  alone: readonly Permission[],
): string {
  if (role === NO_RULE) return 'Кому они разрешены, граф не говорит.';
  if (isOpen(role)) return 'Особой роли для них не нужно.';
  if (alone.length === own.length) return 'Больше никому.';
  return alone.length === 0
    ? 'Каждое названо и для другой роли.'
    : `Из них только этой роли — ${actionCount(alone)}.`;
}

/** Кому разрешены действия одной рамки. */
function termsBrief(g: WebGraph, key: string): Brief | undefined {
  const rule = permissions(g).find((p) => termsKey(p) === key);
  if (!rule) return undefined;
  const words = terms(rule);
  return {
    lead: `${actionCount([rule])}: ${words}.`,
    sections: [
      ...section(
        'Кому',
        rule.roles.map((role) => ({ key: roleKey(role), text: role })),
        'person',
      ),
      ...section(
        'Что',
        rule.operations.map((op) => item(op)),
      ),
    ],
    caveats:
      rule.mode === 'mixed'
        ? [
            'Правило составное: «и» внутри «или». Точную запись ищи в коде операции.',
          ]
        : [],
  };
}

/** Роли с общими действиями — рядом: линии короче. */
function roleOrder(all: readonly Permission[]): string[] {
  const roles = [...new Set(all.flatMap((p) => p.roles))];
  const pairs = all.flatMap((p) =>
    p.roles.flatMap((from, i) =>
      p.roles.slice(i + 1).map((to) => ({ from, to })),
    ),
  );
  return ringOrder(roles, pairs);
}

function isOpen(role: string): boolean {
  return role === ANYONE || role === EVEN_GUEST;
}

const COUNTED = ['', '', 'двух', 'трёх', 'четырёх', 'пяти'];

/** Слова над действиями: сколько ролей нужно. */
function terms({ mode, roles }: Permission): string {
  const n = roles.length;
  switch (mode) {
    case 'any':
      return `хватит любой из ${COUNTED[n] ?? n}`;
    case 'all':
      return n === 2 ? 'нужны обе сразу' : `нужны все ${n} сразу`;
    case 'mixed':
      return 'роли сочетаются по-разному';
    default:
      if (roles[0] === NO_RULE) return 'граф не говорит, кому';
      return isOpen(roles[0] ?? '') ? 'без условий' : 'только эта роль';
  }
}

function together(p: Permission, role: string): string | undefined {
  const others = p.roles.filter((r) => r !== role).map((r) => `«${r}»`);
  if (others.length === 0) return undefined;
  if (p.mode === 'any') return `или ${others.join(', ')}`;
  return p.mode === 'all'
    ? `только вместе: ${others.join(', ')}`
    : `в правиле ещё ${others.join(', ')}`;
}

function blockOf(ctx: LensContext, permission: Permission): Block {
  const { key, roles, operations } = permission;
  // Знак у всех действий один и тот же — без него видны роли.
  const cards = operations.map((op): SceneNode => {
    const { glyph: _, ...c } = card(ctx, op, { w: CARD_W, dense: true });
    // Вид у всех один — разработчику хватит имени.
    const named = ctx.dev ? { ...c, sub: op.id.split('/').at(-1) ?? op.id } : c;
    return { ...named, h: heightFor(named, ctx.measure, 27) };
  });
  const inner = ROLE_W / 2 + GUTTER;
  const first = cards[0];
  // Одно действие одной роли: рамка ничего не добавит.
  if (first && cards.length === 1 && roles.length === 1) {
    return {
      permission,
      h: first.h,
      place: (side, y) => ({
        nodes: [{ ...first, x: side * (inner + PAD + CARD_W / 2), y }],
        edges: [link(roles[0] ?? '', first.key)],
        bands: [],
      }),
    };
  }
  const title = terms(permission);
  const chip = {
    key: termsKey(permission),
    x: 0,
    y: 0,
    w: Math.ceil(ctx.measure(title, 15)) + 20,
    h: 26,
    shape: 'chip' as const,
    role: 'person' as const,
    title,
  };
  const columns = cards.length > 3 ? 2 : 1;
  const rows: SceneNode[][] = [];
  for (let i = 0; i < cards.length; i += columns)
    rows.push(cards.slice(i, i + columns));
  const heights = rows.map((row) => Math.max(...row.map((c) => c.h)));
  const h =
    PAD * 2 + chip.h + heights.reduce((sum, row) => sum + row + ROW_GAP, 4);
  const w = 2 * PAD + STEM + columns * CARD_W;
  return {
    permission,
    h,
    place(side, y) {
      const top = y - h / 2;
      const at = (offset: number): number => side * (inner + offset);
      const chipY = top + PAD + chip.h / 2;
      // Ствол: у двух столбцов — между ними, у одного — со стороны ролей.
      const stem = at(PAD + STEM / 2 + (columns - 1) * CARD_W);
      const from: Point = [at(PAD + chip.w), chipY];
      const nodes: SceneNode[] = [
        { ...chip, x: at(PAD + chip.w / 2), y: chipY },
      ];
      const edges = roles.map((role) => link(role, chip.key));
      let rowTop = top + PAD + chip.h + 4 + ROW_GAP;
      rows.forEach((row, r) => {
        const rowY = rowTop + (heights[r] ?? 0) / 2;
        rowTop += (heights[r] ?? 0) + ROW_GAP;
        row.forEach((c, i) => {
          const near = columns === 2 && i === 0;
          const offset = near
            ? PAD + CARD_W / 2
            : PAD + STEM + (columns - 0.5) * CARD_W;
          const x = at(offset);
          nodes.push({ ...c, x, y: rowY });
          const edge = x + (near ? side : -side) * (CARD_W / 2);
          const start: Point =
            Math.abs(stem) > Math.abs(from[0]) ? from : [stem, chipY + 13];
          edges.push({
            key: `${chip.key}>${c.key}`,
            from: chip.key,
            to: c.key,
            role: 'person',
            style: 'lane',
            points: [start, [stem, chipY], [stem, rowY], [edge, rowY]].filter(
              ([, py], n) => n !== 1 || start[1] === py,
            ) as Point[],
            quiet: true,
            width: 1.5,
          });
        });
      });
      const left = side < 0 ? -inner - w : inner;
      return {
        nodes,
        edges,
        bands: [
          { key: `rule:${key}`, x: left, y: top, w, h, title: '', kind: 'box' },
        ],
      };
    },
  };
}

function link(role: string, to: string): SceneEdge {
  return {
    key: `${roleKey(role)}>${to}`,
    from: roleKey(role),
    to,
    role: role === NO_RULE ? 'plain' : 'person',
    style: 'side',
    width: 2,
  };
}

/** Рамки — по обе стороны поровну и каждая напротив своих ролей. */
function settle(
  people: readonly SceneNode[],
  blocks: readonly Block[],
): Placement[] {
  const index = new Map(people.map((p, i) => [p.key, i]));
  const mean = (values: readonly number[]): number =>
    values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
  const seat = (b: Block): number =>
    mean(b.permission.roles.map((r) => index.get(roleKey(r)) ?? 0));
  const sides: Block[][] = [[], []];
  const load = [0, 0];
  for (const b of [...blocks].sort((a, c) => seat(a) - seat(c))) {
    const s = (load[0] ?? 0) <= (load[1] ?? 0) ? 0 : 1;
    sides[s]?.push(b);
    load[s] = (load[s] ?? 0) + b.h + BOX_GAP;
  }
  const step = Math.max(...load) / Math.max(1, people.length);
  people.forEach((p, i) => {
    p.y = (i - (people.length - 1) / 2) * step;
  });
  const y = new Map<Block, number>();
  for (let pass = 0; pass < 8; pass++) {
    for (const side of sides) {
      const want = side.map((b) => ({
        size: b.h,
        want: mean(
          b.permission.roles.map(
            (r) => people[index.get(roleKey(r)) ?? 0]?.y ?? 0,
          ),
        ),
      }));
      spread(want, BOX_GAP).forEach((at, i) => {
        const b = side[i];
        if (b) y.set(b, at);
      });
    }
    const pull = people.map((p) => ({
      size: p.h,
      want: mean(
        blocks
          .filter((b) => b.permission.roles.some((r) => roleKey(r) === p.key))
          .map((b) => y.get(b) ?? 0),
      ),
    }));
    spread(pull, ROLE_GAP).forEach((at, i) => {
      const p = people[i];
      if (p) p.y = at;
    });
    confine(people, Math.max(...load) / 2);
  }
  return sides.flatMap((side, s) =>
    side.map((b) => b.place(s === 0 ? -1 : 1, y.get(b) ?? 0)),
  );
}

/** Столбец ролей не длиннее рамок: что вылезло снизу и сверху, поджимаем. */
function confine(people: readonly SceneNode[], half: number): void {
  let floor = half;
  for (const p of [...people].reverse()) {
    p.y = Math.min(p.y, floor - p.h / 2);
    floor = p.y - p.h / 2 - ROLE_GAP;
  }
  let roof = Math.min(-half, floor + ROLE_GAP);
  for (const p of people) {
    p.y = Math.max(p.y, roof + p.h / 2);
    roof = p.y + p.h / 2 + ROLE_GAP;
  }
}
