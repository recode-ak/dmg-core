import { describe, expect, test } from 'bun:test';
import { reconcile } from './reconcile';
import { parseServerManifest, type ServerManifest } from './server-manifest';
import type { ServerSnapshot } from './server-snapshot';

/** Вымышленный сервер: процессы, порты, адреса, снятое и порты машины */
function server(): ServerManifest {
  const read = parseServerManifest({
    name: 'demo',
    instances: {
      'my-shop': {
        app: 'shop',
        graph: 'shop',
        processes: { 'my-shop': [6001, 6002], 'shop-worker': [] },
        sites: [{ domain: 'shop.example.com', paths: ['/api/'] }],
      },
      old: {
        title: 'Старое',
        processes: { 'old.service': [6003] },
        retiring: true,
      },
    },
    ports: { '22': 'ssh' },
  });
  if (!read.ok) throw new Error(read.errors.join('\n'));
  return read.value;
}

/** Снимок, в котором всё как в манифесте */
function same(): ServerSnapshot {
  return {
    at: '2030-01-02T03:04:05Z',
    processes: { 'my-shop': true, 'shop-worker': true, 'old.service': true },
    ports: [22, 6001, 6002, 6003],
    outside: [22],
    sites: [{ domain: 'shop.example.com', paths: ['/api/'] }],
    watched: ['my-shop', 'shop-worker'],
    ...{ versions: {}, clients: {}, packages: {} },
  };
}

function after(change: (snapshot: any) => void): readonly string[] {
  const snapshot: any = same();
  change(snapshot);
  return reconcile(server(), snapshot);
}

describe('сверка', () => {
  test('всё совпало — расхождений нет; снятое присмотра не требует', () => {
    expect(reconcile(server(), same())).toEqual([]);
  });

  test('версия не снята — не расхождение', () => {
    expect(same().versions).toEqual({});
  });

  test('процесс из манифеста, которого на сервере нет', () => {
    expect(
      after((s) => {
        delete s.processes['shop-worker'];
      }),
    ).toEqual([
      'процесс shop-worker (my-shop) — в манифесте есть, на сервере нет',
    ]);
  });

  test('процесс стоит: о присмотре не говорим', () => {
    expect(
      after((s) => {
        s.processes['shop-worker'] = false;
        s.watched = ['my-shop'];
      }),
    ).toEqual(['процесс shop-worker (my-shop) — стоит']);
  });

  test('процесс на сервере, которого в манифесте нет, — работает или стоит', () => {
    expect(
      after((s) => {
        s.processes.stray = true;
        s.processes.constructor = false;
      }),
    ).toEqual([
      'процесс stray — на сервере есть, в манифесте нет',
      'процесс constructor — на сервере есть, в манифесте нет',
    ]);
  });

  test('порт из манифеста никто не слушает — приложения и самой машины', () => {
    expect(
      after((s) => {
        s.ports = [6001, 6003];
        s.outside = [];
      }),
    ).toEqual([
      'порт 22 (ssh) — в манифесте есть, никто не слушает',
      'порт 6002 (my-shop) — в манифесте есть, никто не слушает',
    ]);
  });

  test('порт, которого нет в манифесте', () => {
    expect(
      after((s) => {
        s.ports.push(9999);
      }),
    ).toEqual(['порт 9999 — слушают, в манифесте нет']);
  });

  test('открыт наружу порт не из портов машины', () => {
    expect(
      after((s) => {
        s.ports.push(9999);
        s.outside = [22, 6001, 9999];
      }),
    ).toEqual([
      'порт 9999 — слушают, в манифесте нет',
      'порт 6001 (my-shop) — открыт наружу',
      'порт 9999 — открыт наружу',
    ]);
  });

  test('порт машины, открытый только у себя, — не расхождение', () => {
    expect(
      after((s) => {
        s.outside = [];
      }),
    ).toEqual([]);
  });

  test('адрес из манифеста, которого на сервере нет', () => {
    expect(
      after((s) => {
        s.sites = [];
      }),
    ).toEqual([
      'адрес shop.example.com/api/ (my-shop) — в манифесте есть, на сервере нет',
    ]);
  });

  test('адрес на сервере, которого нет в манифесте: и домен, и путь', () => {
    expect(
      after((s) => {
        s.sites[0].paths.push('/admin');
        s.sites.push({ domain: 'x.example.com', paths: ['/', '/'] });
      }),
    ).toEqual([
      'адрес shop.example.com/admin — на сервере есть, в манифесте нет',
      'адрес x.example.com/ — на сервере есть, в манифесте нет',
    ]);
  });

  test('работает без присмотра; лишнее в списке присмотра — не расхождение', () => {
    expect(
      after((s) => {
        s.watched = ['shop-worker', 'ghost'];
      }),
    ).toEqual(['процесс my-shop (my-shop) — работает без присмотра']);
  });
});
