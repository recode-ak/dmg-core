import { WebGraph } from '../graph/web-graph';
import type { WebDocument } from '../graph/web-graph.types';
import { mapLens } from '../lenses/map-lens';
import type { Role } from '../scene/scene.types';
import { button, find, h } from './dom';
import { Viewer } from './viewer';

const LEGEND: readonly (readonly [Role, string])[] = [
  ['person', 'делает человек'],
  ['program', 'программа сама'],
  ['event', 'событие'],
  ['message', 'сообщение'],
  ['data', 'данные'],
];

const graph: WebDocument = JSON.parse(find('#graph').textContent ?? '');
const g = new WebGraph(graph);
const appName = g.ofKind('app')[0]?.label ?? g.doc.app.name;
const viewer = new Viewer(g, appName, mapLens);
const { stage } = viewer;

find('.app').textContent = appName;
find('nav').append(
  ...viewer.lenses.map((lens) => {
    const tab = button(lens.tab, () => viewer.go(lens));
    tab.dataset.lens = lens.id;
    return tab;
  }),
);
find('.legend').append(
  ...LEGEND.map(([role, text]) => h('li', { role }, h('i'), text)),
);
find('.zoom').append(
  button('+', () => stage.zoom(1.25)),
  button('−', () => stage.zoom(0.8)),
  button('целиком', () => stage.fit()),
);
find('.find').addEventListener('click', () => viewer.search());
const dev = find<HTMLInputElement>('.dev input');
dev.addEventListener('change', () => viewer.setDev(dev.checked));
find('.dark').addEventListener('click', () => {
  viewer.setDark(document.documentElement.toggleAttribute('data-dark'));
});

window.addEventListener('keydown', (e) => {
  if (viewer.showKey(e.key)) {
    e.preventDefault();
    return;
  }
  const letterK = e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey);
  if (e.key === 'Escape') viewer.escape();
  else if (!viewer.isChoosing && (['/', '.'].includes(e.key) || letterK)) {
    e.preventDefault();
    viewer.search();
  }
});
window.addEventListener('hashchange', () => viewer.open());

// Размеры узлов считаются по шрифту — ждём его; он внутри файла, это мгновенно.
const faces = ['400 15px', '700 15px'].map((face) =>
  document.fonts.load(`${face} "Roboto Condensed"`, 'Граф a'),
);
Promise.all(faces)
  .catch(() => undefined)
  .then(() => viewer.open());

// Для снимков и проверок: где на экране узел.
Object.assign(window, { graphStage: stage });
