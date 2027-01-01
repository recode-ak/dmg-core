import { button, find } from './dom';
import type { Legend } from './legend';
import { recall, remember } from './memory';
import type { Stage } from './stage/stage';
import { DARK, LIGHT } from './theme';

/** Выбранный фон — общий у карты и страниц приложений. */
const THEME = 'dmg-theme';

/** Что страница с холстом умеет сама. */
export interface StagePage {
  readonly stage: Stage;
  readonly legend: Legend;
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
  const { stage, legend } = page;
  const root = document.documentElement;
  find('.zoom').append(
    button('+', () => stage.zoom(1.25)),
    button('−', () => stage.zoom(0.8)),
    button('целиком', () => stage.fit(true, true)),
  );
  find('.find').addEventListener('click', () => page.search());
  find('.dark').addEventListener('click', () => {
    const dark = root.toggleAttribute('data-dark');
    remember(THEME, dark ? 'dark' : 'light');
    dress(stage, dark);
  });
  const paint = () => {
    // Не выбирали — как в системе.
    const { matches } = matchMedia('(prefers-color-scheme: dark)');
    const dark = (recall(THEME) ?? (matches ? 'dark' : 'light')) === 'dark';
    root.toggleAttribute('data-dark', dark);
    dress(stage, dark);
  };
  paint();
  // «Назад» браузера поднимает страницу из памяти: фон могли сменить на другой.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && recall(THEME)) paint();
  });
  window.addEventListener('keydown', (e) => {
    if (page.ownKey?.(e)) {
      e.preventDefault();
      return;
    }
    // Место клавиши, а не буква: в русской раскладке на ней «л».
    const letterK = e.code === 'KeyK' && (e.ctrlKey || e.metaKey);
    if (e.key === 'Escape') {
      // Открытый поиск лежит поверх легенды — он и закрывается первым.
      if (!page.canSearch || !legend.close()) page.escape();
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
  for (const [role, { fill, on, line }] of Object.entries(theme.roles)) {
    style.setProperty(`--fill-${role}`, fill);
    style.setProperty(`--on-${role}`, on);
    style.setProperty(`--line-${role}`, line);
  }
}
