import { describe, expect, test } from 'bun:test';
import type { MapApp, SystemMap } from '../system/system-map.types';
import { SystemIndex } from './system-index';

const part = (key: string, label: string, about = '') => ({
  key,
  node: key,
  label,
  about,
});
const app = (key: string, label: string, own: Partial<MapApp>): MapApp => ({
  ...{ key, instance: key, label, page: true, modules: [], screens: [] },
  ...{ channels: [], processes: [], addresses: [], needs: [] },
  ...own,
});
const map: SystemMap = {
  server: 'demo',
  apps: [
    app('club', 'Клуб', {
      modules: [part('club/visits', 'Занятия', 'Расписание тренировок')],
      screens: [part('club/ui/visits', 'Занятия')],
    }),
    app('shop', 'Магазин', { modules: [part('shop/orders', 'Заказы')] }),
  ],
  ...{ links: [], order: [], circles: [], declared: [], notes: [] },
};
const index = new SystemIndex(map);

describe('поиск по карте', () => {
  test('тёзки различимы стороной и приложением', () => {
    expect(
      index.find('занятия').map(({ key, side, owner }) => [key, side, owner]),
    ).toEqual([
      ['part:club/visits', 'back', 'Клуб'],
      ['part:club/ui/visits', 'front', 'Клуб'],
    ]);
  });

  test('приложение находится по имени, часть — и по описанию', () => {
    const [shop] = index.find('магазин');
    expect([shop?.key, shop?.side]).toEqual(['app:shop', 'app']);
    expect(index.find('тренировок').map(({ key }) => key)).toEqual([
      'part:club/visits',
    ]);
    expect(index.find('нет такого')).toEqual([]);
  });
});

test('часть знает своё приложение и сторону', () => {
  const screen = index.part('club/ui/visits');
  expect([screen?.app.key, screen?.screen]).toEqual(['club', true]);
  expect(index.part('shop/orders')?.screen).toBe(false);
  expect(index.part('нет')).toBeUndefined();
  expect(index.app('shop')?.label).toBe('Магазин');
});
