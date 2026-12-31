import type { Glyph, Role } from '../scene/scene.types';
import type { View } from './lens.types';
import { GLYPH_WORDS } from './words';

/** Строка легенды: цвет, значок или оба сразу — и что они значат. */
export interface Sign {
  readonly role?: Role;
  readonly glyph?: Glyph;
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
 * Легенда рисунка: только то, что на нём есть. Цвет говорит, кто действует,
 * значок — что это; говорят одно — стоят одной строкой.
 */
export function legendOf({ scene, legend }: View): Sign[] {
  const badges = scene.nodes.flatMap(({ shape, role, glyph }) =>
    // Значок рисуется только на карточке.
    glyph && shape === 'card' ? [{ role, glyph }] : [],
  );
  const roles = new Set<Role>([
    ...scene.nodes.flatMap((n) => [
      n.role,
      ...(n.ring ?? []).map((r) => r.role),
    ]),
    ...scene.edges.map((e) => e.role),
  ]);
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
