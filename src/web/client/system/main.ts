import type { SystemMap } from '../../../system/system-map.types';
import { SystemIndex } from '../../system-index';
import { checkedLine } from '../../system-view';
import { find } from '../dom';
import { launch } from '../shell';
import { SystemViewer } from './viewer';

const map: SystemMap = JSON.parse(find('#system').textContent ?? '');
const viewer = new SystemViewer(new SystemIndex(map));

if (map.checked) find('.app small').textContent = checkedLine(map.checked.at);
// Имени сервера в открытой сборке нет: заголовок вкладки — из разметки.
if (map.server !== undefined) {
  find('.app span').textContent = map.server;
  document.title = `Карта: ${map.server}`;
}
const { matches: dark } = matchMedia('(prefers-color-scheme: dark)');
document.documentElement.toggleAttribute('data-dark', dark);
launch(viewer);
