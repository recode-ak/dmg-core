import { NODE } from '../graph/kinds';
import { WebGraph } from '../graph/web-graph';
import type { WebDocument } from '../graph/web-graph.types';
import { mapLens } from '../lenses/map-lens';
import { find } from './dom';
import { launch } from './shell';
import { Viewer } from './viewer';

const graph: WebDocument = JSON.parse(find('#graph').textContent ?? '');
const g = new WebGraph(graph);
const appName = g.ofKind(NODE.app)[0]?.label ?? g.doc.app.name;
const viewer = new Viewer(g, appName, mapLens);

find('.app').textContent = appName;
const dev = find<HTMLInputElement>('.dev input');
dev.addEventListener('change', () => viewer.setDev(dev.checked));
launch(viewer);
