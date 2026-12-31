import type { MapPart } from '../../../system/system-map.types';
import type { ViewName } from '../../system-view';

/** Вкладка вида. */
export interface ViewTab {
  readonly id: ViewName;
  readonly tab: string;
}

export const VIEW_TABS: Readonly<Record<ViewName, ViewTab>> = {
  back: { id: 'back', tab: 'Бэкенд' },
  both: { id: 'both', tab: 'Бэкенд и фронтенд' },
};

const COUNTS: readonly [keyof NonNullable<MapPart['counts']>, string][] = [
  ['commands', 'Действия'],
  ['queries', 'Просмотры данных'],
  ['events', 'События'],
  ['jobs', 'Фоновые задачи'],
  ['screens', 'Экраны'],
];

export function processLine(name: string, ports: readonly number[]): string {
  if (ports.length === 0) return name;
  return `${name}, ${ports.length > 1 ? 'порты' : 'порт'} ${ports.join(', ')}`;
}

export function countsLine(counts: MapPart['counts']): string {
  return COUNTS.flatMap(([key, word]) => {
    const count = counts?.[key];
    return count ? [`${word}: ${count}`] : [];
  }).join(' · ');
}
