import type { Glyph, Role, SceneEdge } from '../scene/scene.types';
import type { LineWords, View } from './lens.types';
import { GLYPH_WORDS } from './words';

/** Строка легенды: цвет, значок или оба сразу — и что они значат. */
export interface Sign {
  readonly role?: Role;
  readonly glyph?: Glyph;
  /** Линия вместо пятна; `tip` — со стрелкой на конце. */
  readonly line?: 'solid' | 'dashed';
  readonly tip?: boolean;
  readonly text: string;
}

/** Цвета и что они значат, если взгляд не говорит другого. */
const MEANING: readonly (readonly [Role, string])[] = [
  ['person', 'делает человек'],
  ['program', 'программа сама'],
  ['event', 'событие'],
  ['message', 'сообщение'],
  ['data', 'данные'],
  ['fault', 'отказ'],
];

/**
 * Легенда рисунка: только то, что на нём есть; о линиях — `linesOf`. Цвет говорит, кто действует,
 * значок — что это; говорят одно — стоят одной строкой.
 */
export function legendOf({ scene, legend }: View): Sign[] {
  const badges = scene.nodes.flatMap(({ shape, role, glyph }) =>
    // Значок рисуется только на карточке.
    glyph && shape === 'card' ? [{ role, glyph }] : [],
  );
  const roles = new Set<Role>(
    scene.nodes.flatMap((n) => [n.role, ...(n.ring ?? []).map((r) => r.role)]),
  );
  const glyphs = new Set(badges.map((badge) => badge.glyph));
  /** Модуль на сервере и модуль для людей — один значок: различает цвет. */
  const wordOf = (glyph: Glyph): string => {
    if (glyph !== 'module') return GLYPH_WORDS[glyph];
    const own = badges.filter((badge) => badge.glyph === glyph);
    if (own.every(({ role }) => role === 'data')) return 'API-модуль';
    if (own.every(({ role }) => role === 'person')) return 'UI-модуль';
    return GLYPH_WORDS.module;
  };
  const colours = MEANING.filter(([role]) => roles.has(role)).map(
    ([role, words]): Sign => {
      const text = legend?.[role] ?? words;
      const glyph = badges.find(
        (one) => one.role === role && wordOf(one.glyph) === text,
      )?.glyph;
      return glyph ? { role, glyph, text } : { role, text };
    },
  );
  const told = new Set(colours.map((sign) => sign.glyph));
  const icons = (Object.keys(GLYPH_WORDS) as Glyph[])
    .filter((glyph) => glyphs.has(glyph) && !told.has(glyph))
    .map((glyph): Sign => ({ glyph, text: wordOf(glyph) }));
  return [...colours, ...icons];
}

/** Цвет линии — от чего она идёт; у данных и сообщений — к чему. */
const LINES: readonly (readonly [Role, string])[] = [
  ['person', 'от действия человека'],
  ['program', 'от действия программы'],
  ['event', 'от события'],
  ['message', 'приходит сообщение'],
  ['data', 'меняет данные'],
  ['fault', 'отказ'],
  ['plain', 'связь'],
];
const SOFT = 'бывает не всегда';

/** Линии рисунка: сначала цвета, потом пунктир. */
export function linesOf({ scene, lines = {} }: View): Sign[] {
  const { solid = {}, soft = {} } = lines;
  const told = (role: Role) => typeof soft !== 'string' && soft[role];
  return [
    // Цвет объясняет и пунктир — кроме того, о котором взгляд сказал сам.
    ...rowsOf(
      'solid',
      scene.edges.filter((edge) => !edge.soft || !told(edge.role)),
      solid,
    ),
    ...rowsOf(
      'dashed',
      scene.edges.filter((edge) => edge.soft),
      soft,
    ),
  ];
}

function rowsOf(
  line: 'solid' | 'dashed',
  edges: readonly SceneEdge[],
  words: LineWords,
): Sign[] {
  const rows = new Map<string, Sign>();
  for (const [role, general] of LINES) {
    const own = edges.filter((edge) => edge.role === role);
    if (own.length === 0) continue;
    const one = typeof words === 'string' ? words : undefined;
    const coloured = typeof words === 'string' ? undefined : words[role];
    const text = one ?? coloured ?? (line === 'solid' ? general : SOFT);
    const known = rows.get(text);
    // Одно слово у разных цветов — строка не о цвете.
    const aboutColour = !known && !one && text !== SOFT;
    rows.set(text, {
      line,
      ...(aboutColour ? { role } : {}),
      ...(known?.tip || own.some((edge) => edge.arrow) ? { tip: true } : {}),
      text,
    });
  }
  return [...rows.values()];
}
