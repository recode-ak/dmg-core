import { describe, expect, test } from 'bun:test';
import { parseServerSnapshot, type ServerSnapshot } from './server-snapshot';
import { manifest } from './system-map.test-kit';

const VERSION_RULE =
  'версия: «0.29.0», «v0.26.0», короткий SHA, «0.29.0 · 9833670e» или «dmg-core v0.34.0»';
const DATE_RULE = 'дата ISO: «2030-01-02T03:04:05Z»';

/** Вымышленный сервер из трёх экземпляров */
const server = () =>
  manifest({
    'my-shop': { app: 'shop', graph: 'shop' },
    accounts: { graph: 'accounts' },
    bus: { title: 'Шина' },
  });

/** По разу — всё, что бывает в снимке */
function sample(): ServerSnapshot {
  return {
    at: '2030-01-02T03:04:05Z',
    processes: { 'my-shop': true, 'shop-worker': false, Stray_one: true },
    ports: [22, 6001],
    outside: [22],
    sites: [{ domain: 'shop.example.com', paths: ['/api/', '/hooks'] }],
    watched: ['my-shop'],
    versions: { 'my-shop': '1.2.0 · 0a1b2c3d', accounts: '0a1b2c3' },
    clients: { 'my-shop': { accounts: 'v1.0.0' } },
    packages: { bus: { 'dmg-core': 'v0.34.0' } },
  };
}

// `any`: тест портит образец как попало.
type Spoil = (snapshot: any) => void;

function errorsOf(value: unknown): readonly string[] {
  const result = parseServerSnapshot(value, server());
  return result.ok ? [] : result.errors;
}

function broken(spoil: Spoil): readonly string[] {
  const snapshot: any = sample();
  spoil(snapshot);
  return errorsOf(snapshot);
}

describe('снимок сервера', () => {
  test('образец принят и возвращается как есть', () => {
    expect(parseServerSnapshot(sample(), server())).toEqual({
      ok: true,
      value: sample(),
    });
  });

  test('сосед клиента — и имя из external: он на другом сервере', () => {
    const far = manifest(
      { 'my-shop': { app: 'shop', graph: 'shop' } },
      { mail: 'Почта' },
    );
    const snapshot = {
      ...sample(),
      ...{ versions: {}, packages: {} },
      clients: { 'my-shop': { mail: 'v1.0.0' } },
    };

    expect(parseServerSnapshot(snapshot, far).ok).toBe(true);
    for (const spoiled of [
      { ...snapshot, versions: { mail: 'v1.0.0' } },
      { ...snapshot, clients: { mail: {} } },
      { ...snapshot, packages: { mail: {} } },
    ]) {
      expect(parseServerSnapshot(spoiled, far).ok).toBe(false);
    }
  });

  test('пустые списки и записи годятся', () => {
    const empty = {
      at: '2030-01-02T03:04:05+05:00',
      ...{ processes: {}, ports: [], outside: [], sites: [], watched: [] },
      ...{ versions: {}, clients: {}, packages: {} },
    };
    expect(errorsOf(empty)).toEqual([]);
  });

  test('все поля обязательны', () => {
    expect(errorsOf({})).toEqual(
      [
        ...['at', 'processes', 'ports', 'outside', 'sites', 'watched'],
        ...['versions', 'clients', 'packages'],
      ].map((field) => `${field} — поле обязательно`),
    );
    expect(errorsOf([])).toEqual(['снимок — ожидался объект']);
  });

  test.each<[string, Spoil, string]>([
    [
      'лишнее поле',
      (s) => {
        s.watch = [];
      },
      'watch — нет такого поля — похоже на «watched»',
    ],
    [
      'лишнее поле у сайта',
      (s) => {
        s.sites[0].open = true;
      },
      'sites.0.open — нет такого поля',
    ],
    [
      'процесс словом',
      (s) => {
        s.processes['my-shop'] = 'online';
      },
      'processes.my-shop — true или false',
    ],
    [
      'порт строкой',
      (s) => {
        s.ports[1] = '6001';
      },
      'ports.1 — порт — число, без кавычек',
    ],
    [
      'путь без «/»',
      (s) => {
        s.sites[0].paths = ['api'];
      },
      'sites.0.paths.0 — путь начинается с «/»',
    ],
    [
      'пустой домен',
      (s) => {
        s.sites[0].domain = ' ';
      },
      'sites.0.domain — непустая строка',
    ],
    [
      'наружу открыт порт, которого нет среди слушающих',
      (s) => {
        s.outside = [22, 8080];
      },
      'outside.1 — порта 8080 нет в ports',
    ],
    [
      'versions с чужим именем',
      (s) => {
        s.versions.acounts = 'v1.0.0';
      },
      'versions.acounts — такого экземпляра нет в манифесте — похоже на «accounts»',
    ],
    [
      'имя приложения вместо имени экземпляра',
      (s) => {
        s.versions.shop = 'v1.0.0';
      },
      'versions.shop — такого экземпляра нет в манифесте',
    ],
    [
      'clients с чужим именем',
      (s) => {
        s.clients.ghost = {};
      },
      'clients.ghost — такого экземпляра нет в манифесте',
    ],
    [
      'сосед клиента не из манифеста',
      (s) => {
        s.clients['my-shop'].ghost = 'v1.0.0';
      },
      'clients.my-shop.ghost — такого экземпляра нет в манифесте',
    ],
    [
      'packages с чужим именем',
      (s) => {
        s.packages.constructor = {};
      },
      'packages.constructor — такого экземпляра нет в манифесте',
    ],
  ])('отказ: %s', (_, spoil, error) => {
    expect(broken(spoil)).toEqual([error]);
  });

  test.each([
    '0.29.0',
    'v0.26.0',
    '9833670',
    '9833670e',
    '0.29.0 · 9833670e',
    'dmg-core v0.34.0',
  ])('версия %s принята', (version) => {
    expect(
      broken((s) => {
        s.versions.bus = version;
      }),
    ).toEqual([]);
  });

  test.each([
    'git+ssh://git@example.com/team/shop.git#v1.0.0',
    'fatal: not a git repository: /srv/shop',
    'workspace:*',
    '^1.0.0',
    '1.0',
    'v1.0.0-rc.1',
    '9833',
    'ABCDEF12',
    'v0.29.0 · 9833670e',
    'dmg-core 0.34.0',
    '/srv/shop v0.34.0',
    ' 1.0.0',
    '',
  ])('версия %j — отказ, в трёх местах', (version) => {
    expect(
      broken((s) => {
        s.versions.bus = version;
        s.clients['my-shop'].accounts = version;
        s.packages.bus['dmg-core'] = version;
      }),
    ).toEqual([
      `versions.bus — ${VERSION_RULE}`,
      `clients.my-shop.accounts — ${VERSION_RULE}`,
      `packages.bus.dmg-core — ${VERSION_RULE}`,
    ]);
  });

  test.each(['2030-01-02', 'вчера', 'Wed Jan 02 2030', ''])(
    'at %j — отказ',
    (at) => {
      expect(
        broken((s) => {
          s.at = at;
        }),
      ).toEqual([`at — ${DATE_RULE}`]);
    },
  );
});
