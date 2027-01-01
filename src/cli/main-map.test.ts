import { describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/index';

const MAIN = join(import.meta.dir, 'main.ts');
const USAGE_MAP = 'dmg-core map <манифест> --check';
const MANIFEST = { name: 'demo', instances: { bus: { title: 'Шина' } } };

const temp = useTempDir('dmg-core-map-cli-');

/** Процесс `bun main.ts map …` в каталоге без `package.json` и приложения */
function run(...args: string[]) {
  const proc = Bun.spawnSync(['bun', MAIN, 'map', ...args], {
    cwd: temp().path,
  });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

function write(name: string, text: string): void {
  writeFileSync(temp().file(name), text);
}

describe('dmg-core map', () => {
  test('--check годного манифеста — код 0', () => {
    write('server.json', JSON.stringify(MANIFEST));
    const result = run('server.json', '--check');
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(
      'server.json: манифест в порядке, экземпляров — 1\n',
    );
    expect(result.code).toBe(0);
  });

  test('негодный манифест — все ошибки, код 1 без справки и стека', () => {
    write('server.json', '{"instances":{"bus":{"titel":"Шина"}}}');
    const result = run('--check', 'server.json');
    expect(result.stderr).toBe(
      'name — поле обязательно\ninstances.bus.titel — нет такого поля — похоже на «title»\n',
    );
    expect(result.stdout).toBe('');
    expect(result.code).toBe(1);
  });

  test('ошибка разбора — место в файле, код 1', () => {
    write('server.json', '{\n "name":"demo"\n "instances":{}}');
    const result = run('server.json', '--check');
    expect(result.stderr).toStartWith('server.json:3:2 — ');
    expect(result.code).toBe(1);
  });

  test('нет файла — код 1', () => {
    const result = run('server.json', '--check');
    expect(result.stderr).toBe('map: нет файла server.json\n');
    expect(result.code).toBe(1);
  });

  test.each([
    [[], 'map: нужен файл манифеста сервера'],
    [['--check'], 'map: нужен файл манифеста сервера'],
    [['server.json'], 'map: нужны --graphs и --out'],
    [['server.json', '--graphs', 'g'], 'map: нужны --graphs и --out'],
    [['server.json', '--out', 'o'], 'map: нужны --graphs и --out'],
    [['server.json', '--graphs'], 'map: у --graphs нет значения'],
    [['server.json', '--out', '--graphs', 'g'], 'map: у --out нет значения'],
    [['server.json', '--out', 'a', '--out', 'b'], 'map: --out назван дважды'],
    [['server.json', '--check', 'b.json'], 'map: лишний аргумент b.json'],
    [['server.json', '--checks'], 'map: неизвестный флаг --checks'],
    [
      ['server.json', '--check', '--out', 'o'],
      'map: --check страниц не пишет — убери --out',
    ],
    [
      ['server.json', '--graphs', 'g', '--check'],
      'map: --check страниц не пишет — убери --graphs',
    ],
    [
      ['server.json', '--check', '--snapshot'],
      'map: у --snapshot нет значения',
    ],
    [['server.json', '--snapshot', 's'], 'map: нужны --graphs и --out'],
    [['server.json', '--open'], 'map: нужны --graphs и --out'],
    [
      ['server.json', '--graphs', 'g', '--out', 'o', '--open'],
      'map: --open без --snapshot — на странице стоит время сверки',
    ],
    [
      ['server.json', '--check', '--open', '--snapshot', 's'],
      'map: --check страниц не пишет — убери --open',
    ],
    [
      ['server.json', '--check', '--no-pages'],
      'map: --check страниц не пишет — убери --no-pages',
    ],
  ])('ошибка ввода: %j — код 2 и справка', (args, message) => {
    const result = run(...args);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
    expect(result.stderr).toContain(USAGE_MAP);
  });
});

const SERVER = {
  name: 'demo',
  instances: {
    shop: { graph: 'shop' },
    'shop-test': { app: 'shop', graph: 'shop' },
    bus: { title: 'Шина' },
  },
};

function graph(app: string): string {
  return JSON.stringify({
    format: 1,
    app: { name: app, version: '1.2.0' },
    providers: [],
    nodes: [],
    edges: [],
  });
}

const BUILD = ['server.json', '--graphs', 'graphs', '--out', 'site'];

/** Манифест и графы обоих экземпляров */
function server(): void {
  write('server.json', JSON.stringify(SERVER));
  mkdirSync(temp().file('graphs'));
  write('graphs/shop.json', graph('shop'));
  write('graphs/shop-test.json', graph('shop'));
}

/** Имена в каталоге прогона: по ним видно, что временное убрано */
const left = () => readdirSync(temp().path).sort();

describe('dmg-core map: сборка страниц', () => {
  test('карта и страница каждого приложения с графом, права 0755', () => {
    server();
    const result = run(...BUILD);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe('site: карта и страниц приложений — 2\n');
    expect(result.code).toBe(0);
    const site = temp().file('site');
    expect(readdirSync(site).sort()).toEqual(['index.html', 'shop', 'shop~2']);
    expect(readFileSync(join(site, 'index.html'), 'utf8')).toContain(
      'id="system"',
    );
    expect(readFileSync(join(site, 'shop~2/index.html'), 'utf8')).toContain(
      'id="graph"',
    );
    expect(statSync(site).mode & 0o777).toBe(0o755);
    expect(statSync(join(site, 'shop')).mode & 0o777).toBe(0o755);
    expect(statSync(join(site, 'index.html')).mode & 0o777).toBe(0o644);
    expect(left()).toEqual(['graphs', 'server.json', 'site']);
  });

  test('--no-pages — одна карта, и она об этом знает', () => {
    server();
    const result = run(...BUILD, '--no-pages');
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe('site: карта без страниц приложений\n');
    const site = temp().file('site');
    expect(readdirSync(site)).toEqual(['index.html']);
    const html = readFileSync(join(site, 'index.html'), 'utf8');
    expect(html).toContain('"pages":false');
  });

  test('пустой каталог годится, не *.json среди графов не мешает', () => {
    server();
    mkdirSync(temp().file('site'));
    write('graphs/README.md', 'графы');
    expect(run(...BUILD).code).toBe(0);
    expect(existsSync(temp().file('site/index.html'))).toBeTrue();
  });

  function refused(message: string, ...args: string[]): void {
    const before = left();
    const result = run(...(args.length > 0 ? args : BUILD));
    expect(result.stderr).toBe(`${message}\n`);
    expect(result.stdout).toBe('');
    expect(result.code).toBe(1);
    expect(left()).toEqual(before);
  }

  test('нет манифеста, нет каталога графов', () => {
    refused('map: нет файла server.json');
    write('server.json', JSON.stringify(SERVER));
    refused('map: нет каталога graphs');
  });

  test('нет графов — названы все', () => {
    server();
    write('server.json', JSON.stringify(SERVER));
    mkdirSync(temp().file('empty'));
    refused(
      'map: нет графа shop — ждал empty/shop.json\nmap: нет графа shop-test — ждал empty/shop-test.json',
      'server.json',
      '--graphs',
      'empty',
      '--out',
      'site',
    );
  });

  test.each([
    ['bus.json', graph('bus')],
    ['ghost.json', graph('ghost')],
  ])('лишний граф %s', (file, text) => {
    server();
    write(`graphs/${file}`, text);
    refused(`map: лишний граф ${file}`);
  });

  test('не документ графа', () => {
    server();
    write('graphs/shop.json', '{}');
    refused(
      'map: graphs/shop.json — не документ графа формата 1; собери его dmg-core graph',
    );
  });

  test('приложение в графе не то, что в манифесте', () => {
    server();
    write('graphs/shop.json', graph('store'));
    refused(
      'map: в shop.json приложение store, а в манифесте — shop; допиши "app": "store"',
    );
  });

  test('непустой каталог не трогается', () => {
    server();
    mkdirSync(temp().file('site'));
    write('site/keep', '1');
    refused('map: каталог site не пуст — собери в новый');
    expect(readdirSync(temp().file('site'))).toEqual(['keep']);
  });

  test('ссылка, файл, текущий каталог, нет родителя', () => {
    server();
    mkdirSync(temp().file('real'));
    symlinkSync(temp().file('real'), temp().file('link'));
    const to = (out: string) => [
      'server.json',
      '--graphs',
      'graphs',
      '--out',
      out,
    ];
    refused(
      'map: link — ссылка, а не каталог: назови сам каталог',
      ...to('link'),
    );
    refused('map: server.json — файл, а не каталог', ...to('server.json'));
    refused('map: --out . — текущий каталог: назови новый', ...to('.'));
    refused('map: нет каталога a — создай его', ...to('a/site'));
    expect(readdirSync(temp().file('real'))).toEqual([]);
  });
});

/** Снимок сервера `SERVER`; `listened` пуст — расхождений нет */
function snapshot(listened: number[] = [], extra: object = {}): void {
  write(
    'snapshot.json',
    JSON.stringify({
      at: '2030-01-02T03:04:05Z',
      processes: {},
      ports: listened,
      outside: listened,
      ...{ sites: [], watched: [], versions: { shop: '1.2.0' } },
      ...{ clients: {}, packages: {}, ...extra },
    }),
  );
}

const CHECK = ['server.json', '--check', '--snapshot', 'snapshot.json'];
const FOUND = [
  'порт 8080 — слушают, в манифесте нет',
  'порт 8080 — открыт наружу',
];

describe('dmg-core map --snapshot', () => {
  test('--check без расхождений — код 0', () => {
    write('server.json', JSON.stringify(SERVER));
    snapshot();
    const result = run(...CHECK);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(
      'server.json: манифест в порядке, экземпляров — 3; расхождений со снимком нет\n',
    );
    expect(result.code).toBe(0);
  });

  test('--check с расхождениями — список, код 1', () => {
    write('server.json', JSON.stringify(SERVER));
    snapshot([8080]);
    const result = run(...CHECK);
    expect(result.stderr).toBe(`${FOUND.join('\n')}\n`);
    expect(result.stdout).toBe('');
    expect(result.code).toBe(1);
  });

  test('негодный снимок — все отказы с именем файла, код 1', () => {
    write('server.json', JSON.stringify(SERVER));
    snapshot([], { versions: { ghost: '1.0.0' }, at: 'вчера' });
    const result = run(...CHECK);
    expect(result.stderr).toBe(
      'snapshot.json: at — дата ISO: «2030-01-02T03:04:05Z»\nsnapshot.json: versions.ghost — такого экземпляра нет в манифесте\n',
    );
    expect(result.code).toBe(1);
  });

  test('нет файла снимка и ошибка разбора — код 1', () => {
    write('server.json', JSON.stringify(SERVER));
    expect(run(...CHECK)).toMatchObject({
      code: 1,
      stderr: 'map: нет файла snapshot.json\n',
    });
    write('snapshot.json', '{,');
    expect(run(...CHECK).stderr).toStartWith('snapshot.json:1:2 — ');
  });

  test.each([
    [[8080], 2],
    [[], 0],
  ])('сборка пишет страницы и называет число: %j', (listened, count) => {
    server();
    snapshot(listened);
    const result = run(...BUILD, '--snapshot', 'snapshot.json');
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(
      `site: карта и страниц приложений — 2, расхождений — ${count}\n`,
    );
    expect(result.code).toBe(0);
    const html = readFileSync(temp().file('site/index.html'), 'utf8');
    expect(html).toContain('"checked":{"at":"2030-01-02T03:04:05Z"');
  });

  test('граф не от той версии, что на сервере, — тоже расхождение', () => {
    server();
    snapshot([], { versions: { shop: '2.0.0' } });
    const result = run(...BUILD, '--snapshot', 'snapshot.json');
    expect(result.stdout).toEndWith('расхождений — 1\n');
    const html = readFileSync(temp().file('site/index.html'), 'utf8');
    expect(html).toContain('граф shop — от версии 1.2.0, на сервере 2.0.0');
  });

  test('негодный снимок при сборке — каталога нет', () => {
    server();
    write('snapshot.json', '{}');
    const result = run(...BUILD, '--snapshot', 'snapshot.json');
    expect(result.code).toBe(1);
    expect(left()).toEqual(['graphs', 'server.json', 'snapshot.json']);
  });
});
