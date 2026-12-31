import { expect, test } from 'bun:test';
import type { SystemMap } from '../system/system-map.types';
import { SystemPage } from './system-page';

const map: SystemMap = {
  server: '</script><script>alert(1)</script>',
  apps: [],
  links: [],
  order: [],
  circles: [],
  declared: [],
  notes: [],
};

test('страница самодостаточна, а данные остаются текстом', async () => {
  const html = await new SystemPage(map).html();
  expect(html).toStartWith('<!doctype html>');
  expect(html).not.toContain('<!--');
  expect(html.match(/@font-face/g)).toHaveLength(4);
  // страница карты, а не графа: свои разметка и стили
  expect(html).toContain('id="system"');
  expect(html).toContain('.channels');
  expect(html).not.toMatch(/(src|href)="|url\((?!data:|#)|@import/);
  expect(html).not.toContain('alert(1)</script>');
  const [, json = ''] =
    /<script type="application\/json" id="system">(.*?)<\/script>/s.exec(
      html,
    ) ?? [];
  expect(JSON.parse(json)).toEqual(map);
});
