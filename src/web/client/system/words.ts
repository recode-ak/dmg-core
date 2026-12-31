import type { MapPart } from '../../../system/system-map.types';
import type { ViewName } from '../../system-view';

export const VIEW_WORDS: Readonly<Record<ViewName, string>> = {
  back: 'Бэк',
  front: 'Фронт',
  both: 'Вместе',
};

const COUNTS: readonly [keyof NonNullable<MapPart['counts']>, string][] = [
  ['commands', 'Действия'],
  ['queries', 'Запросы'],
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
