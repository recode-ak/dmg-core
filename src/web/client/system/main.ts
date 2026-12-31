import type { SystemMap } from '../../../system/system-map.types';
import { SystemIndex } from '../../system-index';
import { find } from '../dom';
import { dress, launch } from '../shell';
import { SystemViewer } from './viewer';

const map: SystemMap = JSON.parse(find('#system').textContent ?? '');
const viewer = new SystemViewer(new SystemIndex(map));

find('.app span').textContent = map.server;
document.title = `Карта: ${map.server}`;
const { matches: dark } = matchMedia('(prefers-color-scheme: dark)');
document.documentElement.toggleAttribute('data-dark', dark);
dress(viewer.stage, dark);
launch(viewer);
