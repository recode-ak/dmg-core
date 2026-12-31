import { describe, expect, test } from 'bun:test';
import { DomainProvider } from '../graph/domain/domain-provider';
import { shopWithStock } from '../graph/external.test-kit';
import { GraphBuilder } from '../graph/graph-builder';
import { GraphDocument } from '../graph/graph-document';
import type { WebDocument } from '../web/graph/web-graph.types';
import { openPart } from './open-part';
import type { ServerManifest } from './server-manifest';
import { buildSystemMap } from './system-map';
import { graph, manifest, module } from './system-map.test-kit';

/** Клуб зовёт «Заказы»; `ownerApp` — чьи они */
function client(app: string, ownerApp = 'shop'): WebDocument {
  return graph(
    app,
    app,
    [
      ...module(app, 'members', ['join']),
      ...module(app, 'orders', ['place'], { external: true, ownerApp }),
    ],
    [[`${app}/members/join`, 'calls', `${app}/orders/place`]],
  );
}

const shop = graph('shop', 'Магазин', module('shop', 'orders', ['place']));

function open(
  server: ServerManifest,
  graphs: Record<string, WebDocument>,
): ReturnType<typeof openPart> {
  const snapshot = {
    at: '2030-01-02T03:04:05Z',
    ...{ processes: {}, ports: [], outside: [], sites: [], watched: [] },
    ...{ versions: {}, clients: {}, packages: {} },
  };
  const map = buildSystemMap(server, graphs, snapshot, { retiringLast: true });
  return openPart(map, server);
}

describe('openPart', () => {
  test('снятый клиент: ни приложения, ни связи, ни модуля, названного им', () => {
    const server = manifest({
      old: { graph: 'old', retiring: true },
      mail: { title: 'Почта' },
      club: { graph: 'club' },
    });
    const map = open(server, {
      old: client('old', 'mail'),
      club: client('club', 'mail'),
    });
    expect(map.apps.map((app) => app.key)).toEqual(['mail', 'club']);
    expect(map.links.map((link) => [link.from, link.to])).toEqual([
      ['club/members', 'mail/orders'],
    ]);
    // подпись и узел — от оставшегося клиента
    expect(map.apps[0]?.modules.map((part) => part.node)).toEqual([
      'club/orders',
    ]);
  });

  test('звал только снятый — модуля у сервиса без графа нет', () => {
    const server = manifest({
      old: { graph: 'old', retiring: true },
      mail: { title: 'Почта' },
    });
    const map = open(server, { old: client('old', 'mail') });
    expect(map.apps).toMatchObject([{ key: 'mail', modules: [] }]);
    expect(map.links).toEqual([]);
  });

  test('снятый тёзка не отнимает хозяина у связи с ownerApp', () => {
    const owner = (app: string) =>
      graph(app, app, module(app, 'stock', ['reserve']));
    const client = GraphDocument.of(
      new GraphBuilder()
        .add(new DomainProvider(shopWithStock(true, undefined, 'depot')))
        .build(),
      { app: { name: 'shop', version: '1.0.0' } },
    ).toJSON() as unknown as WebDocument;
    const server = manifest({
      'depot-old': { graph: 'old', retiring: true },
      depot: { graph: 'depot' },
      shop: { graph: 'shop' },
    });

    const map = open(server, {
      'depot-old': owner('depot-old'),
      depot: owner('depot'),
      shop: client,
    });

    expect(map.links.map((link) => [link.from, link.to])).toEqual([
      ['shop/orders', 'depot/stock'],
    ]);
  });

  test('сосед на другом сервере: имя из графа, без подписи и пометки', () => {
    const server = manifest(
      { old: { graph: 'old', retiring: true }, club: { graph: 'club' } },
      { mail: 'Подпись', gone: 'Ушедший' },
    );

    const map = open(server, {
      old: client('old', 'gone'),
      club: client('club', 'mail'),
    });

    expect(map.apps.slice(1)).toEqual([
      {
        ...{ key: 'mail', label: 'mail', page: false },
        modules: [
          {
            ...{ key: 'mail/orders', node: 'club/orders' },
            ...{ label: 'orders', about: 'Про orders' },
          },
        ],
        ...{ screens: [], channels: [] },
        ...{ processes: [], addresses: [], needs: [] },
      },
    ]);
    expect(map.links.map((link) => [link.from, link.to])).toEqual([
      ['club/members', 'mail/orders'],
    ]);
  });

  test('двойник под снос: номер и имя достаются оставшемуся', () => {
    const server = manifest({
      'shop-old': { app: 'shop', graph: 'shop', retiring: true },
      'shop-new': { app: 'shop', graph: 'shop' },
      club: { graph: 'club' },
    });
    const map = open(server, {
      'shop-old': shop,
      'shop-new': shop,
      club: client('club'),
    });
    expect(map.apps.map(({ key, label }) => [key, label])).toEqual([
      ['shop', 'Магазин'],
      ['club', 'club'],
    ]);
    expect(map.links).toEqual([
      {
        from: 'club/members',
        to: 'shop/orders',
        uses: [expect.objectContaining({ op: 'orders/place' })],
      },
    ]);
  });

  test('без открытой сборки номера — по порядку манифеста', () => {
    const server = manifest({
      'shop-old': { app: 'shop', graph: 'shop', retiring: true },
      'shop-new': { app: 'shop', graph: 'shop' },
    });
    const map = buildSystemMap(server, { 'shop-old': shop, 'shop-new': shop });
    expect(map.apps.map((app) => [app.key, app.instance])).toEqual([
      ['shop', 'shop-old'],
      ['shop~2', 'shop-new'],
    ]);
  });

  test('два живых экземпляра различаются номером, а не именем экземпляра', () => {
    const server = manifest({
      north: { app: 'shop', graph: 'shop' },
      south: { app: 'shop', graph: 'shop' },
    });
    const map = open(server, { north: shop, south: shop });
    expect(map.apps.map((app) => app.label)).toEqual([
      'Магазин (1)',
      'Магазин (2)',
    ]);
    expect(JSON.stringify(map)).not.toMatch(/north|south/);
  });

  test('без хозяина — ни узла, ни связи', () => {
    const server = manifest({ club: { graph: 'club' } });
    const map = open(server, { club: client('club', 'ghost') });
    expect(map.apps.map((app) => app.key)).toEqual(['club']);
    expect(map.links).toEqual([]);
    expect(map.notes).toEqual([]);
  });

  test('домен — только с open, без путей и по разу', () => {
    const server = manifest({
      site: {
        title: 'Сайт',
        sites: [
          { domain: 'a.example', paths: ['/', '/api/'], open: true },
          { domain: 'b.example', paths: ['/hook'] },
        ],
      },
    });
    const [site] = open(server, {}).apps;
    expect(site?.addresses).toEqual(['a.example']);
  });
});
