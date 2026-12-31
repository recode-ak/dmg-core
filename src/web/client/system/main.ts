import type { SystemMap } from '../../../system/system-map.types';
import { SystemIndex } from '../../system-index';
import { checkedLine } from '../../system-view';
import { find } from '../dom';
import { launch } from '../shell';
import { SystemViewer } from './viewer';

const map: SystemMap = JSON.parse(find('#system').textContent ?? '');
const viewer = new SystemViewer(new SystemIndex(map));

find('.app span').textContent = map.server;
if (map.checked) find('.app small').textContent = checkedLine(map.checked.at);
document.title = `Карта: ${map.server}`;
const { matches: dark } = matchMedia('(prefers-color-scheme: dark)');
document.documentElement.toggleAttribute('data-dark', dark);
launch(viewer);
