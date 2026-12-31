import { button, find, h } from './dom';
import type { Stage } from './stage/stage';
import { DARK, LIGHT } from './theme';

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
  find('.zoom').append(
    button('+', () => stage.zoom(1.25)),
    button('−', () => stage.zoom(0.8)),
    button('целиком', () => stage.fit(true, true)),
  );
  find('.find').addEventListener('click', () => page.search());
  find('.dark').addEventListener('click', () => {
    dress(stage, document.documentElement.toggleAttribute('data-dark'));
  });
  window.addEventListener('keydown', (e) => {
    if (page.ownKey?.(e)) {
      e.preventDefault();
      return;
    }
    // Место клавиши, а не буква: в русской раскладке на ней «л».
    const letterK = e.code === 'KeyK' && (e.ctrlKey || e.metaKey);
    if (e.key === 'Escape') page.escape();
    else if (page.canSearch && (['/', '.'].includes(e.key) || letterK)) {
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

export function dress(stage: Stage, dark: boolean): void {
  stage.dress(dark ? DARK : LIGHT);
}

/** Цвета рисунка и что они значат; `sign` — знак, если он на рисунке есть. */
export function drawLegend(
  colours: readonly (readonly [role: string, text: string, sign?: string])[],
): void {
  find('.legend').hidden = colours.length === 0;
  find('.legend').replaceChildren(
    ...colours.map(([role, text, sign]) =>
      h('li', { role }, h('i', {}, sign), text),
    ),
  );
}
