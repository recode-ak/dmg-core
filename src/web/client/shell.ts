import type { Glyph } from '../scene/scene.types';
import { DemoNote } from './demo';
import { button, find, h } from './dom';
import type { Stage } from './stage/stage';
import { DARK, GLYPHS, LIGHT } from './theme';

/** Что страница с холстом умеет сама. */
export interface StagePage {
  readonly stage: Stage;
  /** Открывает то, что в адресе. */
  open(): void;
  search(): void;
  readonly canSearch: boolean;
  escape(): void;
  /** Клавиша, которую страница забрала себе. */
  ownKey?(e: KeyboardEvent): boolean;
}

/** Общее у страниц с холстом: кнопки масштаба, поиск, клавиши, фон и шрифт. */
export function launch(page: StagePage): void {
  const { stage } = page;
  const root = document.documentElement;
  const demo = new DemoNote(() => stage.chosen);
  find('.legend').prepend(demo.root);
  find('.zoom').append(
    button('+', () => stage.zoom(1.25)),
    button('−', () => stage.zoom(0.8)),
    button('целиком', () => stage.fit(true, true)),
  );
  find('.find').addEventListener('click', () => page.search());
  find('.dark').addEventListener('click', () => {
    dress(stage, root.toggleAttribute('data-dark'));
  });
  dress(stage, root.hasAttribute('data-dark'));
  window.addEventListener('keydown', (e) => {
    if (page.ownKey?.(e)) {
      e.preventDefault();
      return;
    }
    // Место клавиши, а не буква: в русской раскладке на ней «л».
    const letterK = e.code === 'KeyK' && (e.ctrlKey || e.metaKey);
    if (e.key === 'Escape') {
      if (!demo.close()) page.escape();
    } else if (page.canSearch && (['/', '.'].includes(e.key) || letterK)) {
      e.preventDefault();
      page.search();
    }
  });
  window.addEventListener('hashchange', () => page.open());

  // Размеры узлов считаются по шрифту — ждём его; он внутри файла, это мгновенно.
  const faces = ['400 15px', '700 15px'].map((face) =>
    document.fonts.load(`${face} "Roboto Condensed"`, 'Граф a'),
  );
  Promise.all(faces)
    .catch(() => undefined)
    .then(() => page.open());

  // Для снимков и проверок: где на экране узел.
  Object.assign(window, { graphStage: stage });
}

function dress(stage: Stage, dark: boolean): void {
  const theme = dark ? DARK : LIGHT;
  stage.dress(theme);
  // Легенда красит значки, как карточки: у холста свои оттенки, не текста.
  const { style } = document.documentElement;
  for (const [role, { fill, on }] of Object.entries(theme.roles)) {
    style.setProperty(`--fill-${role}`, fill);
    style.setProperty(`--on-${role}`, on);
  }
}

/** Строка легенды: пятно цвета, значок или стрелка — и что они значат. */
export interface LegendLine {
  /** Цвет; нет — значок бывает любого. */
  readonly role?: string;
  readonly glyph?: Glyph;
  readonly arrow?: string;
  readonly text: string;
}

/** Рисует легенду; отдаёт, сколько места снизу она занимает, px. */
export function drawLegend(lines: readonly LegendLine[]): number {
  const legend = find('.legend');
  const demo = legend.querySelector('.demo') ?? '';
  legend.replaceChildren(
    demo,
    ...lines.map(({ role, glyph, arrow, text }) => {
      const kind = [glyph && 'glyph', arrow && 'arrow', !role && 'any'];
      const mark = h('i', { class: kind.filter(Boolean).join(' ') }, arrow);
      if (glyph) mark.append(iconOf(glyph));
      if (role) {
        mark.style.setProperty('--fill', `var(--fill-${role}, var(--c))`);
        mark.style.setProperty('--on', `var(--on-${role}, var(--card))`);
      }
      return h('li', { role }, mark, text);
    }),
  );
  return Math.max(LEGEND, legend.offsetHeight + 20);
}

/** Место под легенду в одну строку и кнопки масштаба, px. */
const LEGEND = 44;

/** Значок рисунка — картинкой страницы. */
function iconOf(glyph: Glyph): SVGElement {
  const make = (tag: string, attrs: Readonly<Record<string, string>>) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) {
      el.setAttribute(key, value);
    }
    return el as SVGElement;
  };
  const svg = make('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' });
  for (const [how, d] of GLYPHS[glyph]) {
    svg.append(make('path', { d, class: how === 'f' ? 'fill' : 'line' }));
  }
  return svg;
}
