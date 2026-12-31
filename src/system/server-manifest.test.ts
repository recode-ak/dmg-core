import { describe, expect, test } from 'bun:test';
import { parseServerManifest, type ServerManifest } from './server-manifest';

const NAME_RULE = 'имя: строчные латинские буквы, цифры, «-» и «.»';

/** Вымышленный сервер: по разу — всё, что бывает в манифесте */
function sample(): ServerManifest {
  return {
    name: 'demo',
    instances: {
      'my-shop': {
        app: 'shop',
        graph: 'shop',
        processes: { 'my-shop': [6001, 6002], 'shop-worker': [] },
        sites: [{ domain: 'shop.example.com', paths: ['/api/', '/hooks'] }],
        needs: ['bus', 'mail'],
      },
      accounts: { graph: 'accounts', processes: { accounts: [6003] } },
      bus: {
        title: 'Шина событий',
        description: 'События между приложениями',
        processes: { 'bus.service': [6004] },
      },
      landing: {
        title: 'Сайт',
        sites: [{ domain: 'example.com', paths: ['/'], open: true }],
        retiring: true,
      },
    },
    external: { mail: 'Почта' },
    ports: { '22': 'ssh', '443': 'nginx' },
  };
}

// `any`: тест портит образец как попало.
type Draft = any;
type Spoil = (manifest: Draft) => void;

function errorsOf(value: unknown): readonly string[] {
  const result = parseServerManifest(value);
  return result.ok ? [] : result.errors;
}

/** Ошибки образца после порчи */
function broken(spoil: Spoil): readonly string[] {
  const manifest: Draft = sample();
  spoil(manifest);
  return errorsOf(manifest);
}

/** `JSON.parse` даёт `__proto__` своим ключом — присваивание так не умеет */
function withKey(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true });
}

describe('манифест сервера', () => {
  test('образец принят и возвращается как есть', () => {
    expect(parseServerManifest(sample())).toEqual({
      ok: true,
      value: sample(),
    });
  });

  test('два экземпляра одного приложения', () => {
    const errors = broken((m) => {
      m.instances['shop-2'] = { app: 'shop', graph: 'shop' };
    });
    expect(errors).toEqual([]);
  });

  test('external и ports необязательны', () => {
    expect(
      errorsOf({ name: 'demo', instances: { bus: { title: 'Шина' } } }),
    ).toEqual([]);
  });

  test.each<[string, Spoil, string]>([
    [
      'опечатка в поле',
      (m) => {
        const shop = m.instances['my-shop'];
        shop.procesess = shop.processes;
        delete shop.processes;
      },
      'instances.my-shop.procesess — нет такого поля — похоже на «processes»',
    ],
    [
      'опечатка в поле сайта',
      (m) => {
        m.instances.landing.sites[0].opem = true;
      },
      'instances.landing.sites.0.opem — нет такого поля — похоже на «open»',
    ],
    [
      'неизвестное поле',
      (m) => {
        m.instances.accounts.settings = {};
      },
      'instances.accounts.settings — нет такого поля',
    ],
    [
      'нет name',
      (m) => {
        delete m.name;
      },
      'name — поле обязательно',
    ],
    [
      'нет instances',
      (m) => {
        delete m.instances;
      },
      'instances — поле обязательно',
    ],
    [
      'нет domain',
      (m) => {
        delete m.instances.landing.sites[0].domain;
      },
      'instances.landing.sites.0.domain — поле обязательно',
    ],
    [
      'пустая строка',
      (m) => {
        m.instances.bus.title = '';
      },
      'instances.bus.title — непустая строка',
    ],
    [
      'одни пробелы',
      (m) => {
        m.external.mail = '  ';
      },
      'external.mail — непустая строка',
    ],
    [
      'пустое имя',
      (m) => {
        m.name = '';
      },
      'name — непустая строка',
    ],
    [
      'порт строкой',
      (m) => {
        m.instances.accounts.processes.accounts = ['6003'];
      },
      'instances.accounts.processes.accounts.0 — порт — число, без кавычек',
    ],
    [
      'порт дробный',
      (m) => {
        m.instances.accounts.processes.accounts = [6003.5];
      },
      'instances.accounts.processes.accounts.0 — порт — целое число',
    ],
    [
      'порт 70000',
      (m) => {
        m.instances.accounts.processes.accounts = [70000];
      },
      'instances.accounts.processes.accounts.0 — порт от 1 до 65535',
    ],
    [
      'порт 0',
      (m) => {
        m.instances.accounts.processes.accounts = [0];
      },
      'instances.accounts.processes.accounts.0 — порт от 1 до 65535',
    ],
    [
      'число вместо списка портов',
      (m) => {
        m.instances.accounts.processes.accounts = 6003;
      },
      'instances.accounts.processes.accounts — список портов; портов нет — []',
    ],
    [
      'sites не списком',
      (m) => {
        m.instances.landing.sites = {};
      },
      'instances.landing.sites — ожидался список',
    ],
    [
      'путь без «/»',
      (m) => {
        m.instances.landing.sites[0].paths = ['api'];
      },
      'instances.landing.sites.0.paths.0 — путь начинается с «/»',
    ],
    [
      'ключ ports не номер',
      (m) => {
        m.ports.ssh = 'ssh';
      },
      'ports.ssh — номер порта — от 1 до 65535',
    ],
    [
      'open: false',
      (m) => {
        m.instances.landing.sites[0].open = false;
      },
      'instances.landing.sites.0.open — true или без поля',
    ],
    [
      'retiring: false',
      (m) => {
        m.instances.landing.retiring = false;
      },
      'instances.landing.retiring — true или без поля',
    ],
    [
      'instances пуст',
      (m) => {
        m.instances = {};
      },
      'instances — нет ни одного экземпляра',
    ],
    [
      'порт занят другим экземпляром',
      (m) => {
        m.instances.accounts.processes.accounts = [6001];
      },
      'instances.accounts.processes.accounts — порт 6001 уже занят: my-shop',
    ],
    [
      'порт самой машины',
      (m) => {
        m.instances.accounts.processes.accounts = [443];
      },
      'instances.accounts.processes.accounts — порт 443 уже занят: nginx',
    ],
    [
      'порт дважды в одном списке',
      (m) => {
        m.instances.accounts.processes.accounts = [6003, 6003];
      },
      'порт 6003 уже занят: accounts',
    ],
    [
      'процесс дважды',
      (m) => {
        m.instances.accounts.processes = { 'my-shop': [] };
      },
      'instances.accounts.processes.my-shop — процесс уже записан у «my-shop»',
    ],
    [
      'домен с путём дважды',
      (m) => {
        m.instances.accounts.sites = [{ domain: 'example.com', paths: ['/'] }];
      },
      'instances.landing.sites — example.com/ уже записан у «accounts»',
    ],
    [
      'needs с опечаткой',
      (m) => {
        m.instances['my-shop'].needs = ['mall'];
      },
      'instances.my-shop.needs — «mall» нет ни среди приложений, ни в external — похоже на «mail»',
    ],
    [
      'needs именем экземпляра',
      (m) => {
        m.instances.accounts.needs = ['my-shop'];
      },
      'instances.accounts.needs — «my-shop» нет ни среди приложений, ни в external — приложение зовут «shop»',
    ],
    [
      'needs на себя',
      (m) => {
        m.instances['my-shop'].needs = ['shop'];
      },
      'instances.my-shop.needs — приложение нужно само себе',
    ],
    [
      'needs повтор',
      (m) => {
        m.instances.accounts.needs = ['mail', 'mail'];
      },
      'instances.accounts.needs — повтор «mail»',
    ],
    [
      'external с именем приложения',
      (m) => {
        m.external.shop = 'Лавка';
      },
      'external.shop — так уже зовут приложение',
    ],
    [
      'external с именем экземпляра',
      (m) => {
        m.instances['shop-two'] = { app: 'shop', graph: 'shop' };
        m.external['shop-two'] = 'Лавка';
      },
      'external.shop-two — так уже зовут экземпляр',
    ],
    [
      'graph вместе с title',
      (m) => {
        m.instances.accounts.title = 'Учётки';
      },
      'instances.accounts.title — лишнее: у приложения с графом название берётся из графа',
    ],
    [
      'graph вместе с description',
      (m) => {
        m.instances.accounts.description = 'Учётки и вход';
      },
      'instances.accounts.description — лишнее: у приложения с графом пояснение берётся из графа',
    ],
    [
      'пустое description',
      (m) => {
        m.instances.bus.description = '';
      },
      'instances.bus.description — непустая строка',
    ],
    [
      'ни graph, ни title',
      (m) => {
        delete m.instances.bus.title;
      },
      'instances.bus.title — нужно: графа нет, название взять неоткуда',
    ],
    [
      'приложение index.html полем app',
      (m) => {
        m.instances.accounts.app = 'index.html';
      },
      'instances.accounts.app — «index.html» занято файлом карты',
    ],
    [
      'приложение index.html ключом экземпляра',
      (m) => {
        m.instances['index.html'] = { title: 'X' };
      },
      'instances.index.html — «index.html» занято файлом карты',
    ],
  ])('%s — одна ошибка', (_, spoil, message) => {
    const errors = broken(spoil);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(message);
  });

  test.each<[string, Spoil]>([
    ['имя с цифры 0', (m) => (m.name = '0-demo')],
    ['имя с цифры 9', (m) => (m.name = '9-demo')],
    ['порт процесса 1', (m) => (m.instances.accounts.processes.accounts = [1])],
    [
      'порт процесса 65535',
      (m) => (m.instances.accounts.processes.accounts = [65535]),
    ],
    ['порт машины 9', (m) => (m.ports['9'] = 'x')],
    ['порт машины 9999', (m) => (m.ports['9999'] = 'x')],
    ['порт машины 65535', (m) => (m.ports['65535'] = 'x')],
  ])('граница: %s — принято', (_, change) => {
    expect(broken(change)).toEqual([]);
  });

  test.each(['0', '080', '1e3', '65536', '100000'])(
    'порт машины «%s» — отказ',
    (key) => {
      expect(broken((m) => (m.ports[key] = 'x'))).toEqual([
        `ports.${key} — номер порта — от 1 до 65535`,
      ]);
    },
  );

  test('порт процесса 65536 — отказ', () => {
    expect(
      broken((m) => (m.instances.accounts.processes.accounts = [65536])),
    ).toEqual(['instances.accounts.processes.accounts.0 — порт от 1 до 65535']);
  });

  test.each<[string, Spoil, string[]]>([
    [
      'имя в needs числом',
      (m) => (m.instances.accounts.needs = [5]),
      ['instances.accounts.needs.0 — имя — строкой'],
    ],
    [
      'needs строкой',
      (m) => (m.instances.accounts.needs = 'mail'),
      ['instances.accounts.needs — ожидался список'],
    ],
    [
      'paths строкой',
      (m) => (m.instances.landing.sites[0].paths = '/'),
      ['instances.landing.sites.0.paths — ожидался список путей'],
    ],
    [
      'два пути числом — не повтор адреса',
      (m) => (m.instances.landing.sites[0].paths = [5, 5]),
      [
        'instances.landing.sites.0.paths.0 — путь — строкой',
        'instances.landing.sites.0.paths.1 — путь — строкой',
      ],
    ],
    [
      'два сайта без домена — не повтор адреса',
      (m) => (m.instances.landing.sites = [{ paths: ['/'] }, { paths: ['/'] }]),
      [
        'instances.landing.sites.0.domain — поле обязательно',
        'instances.landing.sites.1.domain — поле обязательно',
      ],
    ],
    [
      'instances списком — правила по нему не идут',
      (m) => (m.instances = [{ needs: ['nowhere'] }]),
      ['instances — ожидался объект'],
    ],
    [
      'нет external, а needs чужого не знает',
      (m) => {
        delete m.external;
        m.instances['my-shop'].needs = ['nowhere'];
      },
      [
        'instances.my-shop.needs — «nowhere» нет ни среди приложений, ни в external',
      ],
    ],
    [
      'три лишние буквы — уже не опечатка',
      (m) => (m.instances.accounts.needs = ['mailxyz']),
      [
        'instances.accounts.needs — «mailxyz» нет ни среди приложений, ни в external',
      ],
    ],
    [
      'все поля, кроме graph и title',
      (m) => {
        delete m.instances['my-shop'].graph;
        m.instances['my-shop'].retiring = true;
      },
      ['instances.my-shop.title — нужно: графа нет, название взять неоткуда'],
    ],
    [
      'опечатка в graph — без второй ошибки',
      (m) => (m.instances.bus = { grap: 'bus' }),
      ['instances.bus.grap — нет такого поля — похоже на «graph»'],
    ],
  ])('%s', (_, spoil, expected) => {
    expect(broken(spoil)).toEqual(expected);
  });

  test('экземпляр index.html с другим именем приложения — принят', () => {
    expect(
      broken((m) => {
        m.instances['index.html'] = { app: 'x', title: 'X' };
      }),
    ).toEqual([]);
  });

  // Имена становятся путями файлов и ссылками страницы.
  describe.each([
    '..',
    'a/../b',
    '%2e%2e',
    'javascript:x',
    'a.example"com',
    '../x',
    'Shop',
  ])('имя %s — отказ', (name) => {
    test.each<[string, string, Spoil]>([
      [
        'app',
        'instances.accounts.app',
        (m) => (m.instances.accounts.app = name),
      ],
      [
        'graph',
        'instances.accounts.graph',
        (m) => (m.instances.accounts.graph = name),
      ],
      [
        'ключ instances',
        `instances.${name}`,
        (m) => (m.instances[name] = { title: 'X' }),
      ],
      [
        'domain',
        'instances.landing.sites.0.domain',
        (m) => (m.instances.landing.sites[0].domain = name),
      ],
    ])('%s', (_, at, spoil) => {
      expect(broken(spoil)).toEqual([`${at} — ${NAME_RULE}`]);
    });
  });

  test.each([[null], [[]], ['x'], [1]])(
    'манифест %j — ожидался объект',
    (value) => {
      expect(errorsOf(value)).toEqual(['манифест — ожидался объект']);
    },
  );

  // Объект каждого уровня: `[]` и `null` — не пустой объект.
  describe.each([[[]], [null]])('%j вместо объекта', (value) => {
    test.each<[string, Spoil]>([
      ['instances', (m) => (m.instances = value)],
      ['instances.bus', (m) => (m.instances.bus = value)],
      ['instances.bus.processes', (m) => (m.instances.bus.processes = value)],
      [
        'instances.landing.sites.0',
        (m) => (m.instances.landing.sites = [value]),
      ],
      ['external', (m) => (m.external = value)],
      ['ports', (m) => (m.ports = value)],
    ])('%s', (at, spoil) => {
      const errors = broken(spoil);
      expect(errors).toEqual([`${at} — ожидался объект`]);
    });
  });

  test.each(['constructor', 'prototype'])(
    'имя %s — обычное: экземпляр и external проверяются, а не теряются',
    (key) => {
      expect(
        broken((m) => {
          m.instances[key] = { title: 'X', needs: [key] };
        }),
      ).toEqual([`instances.${key}.needs — приложение нужно само себе`]);
      expect(
        broken((m) => {
          m.external[key] = '';
        }),
      ).toEqual([`external.${key} — непустая строка`]);
    },
  );

  test.each(['__proto__', 'toString'])(
    'имя %s у экземпляра и external — отказ по имени',
    (key) => {
      for (const [at, value] of [
        ['instances', { title: 'X' }],
        ['external', 'X'],
      ] as const) {
        const errors = broken((m) => withKey(m[at], key, value));
        expect(errors).toEqual([`${at}.${key} — ${NAME_RULE}`]);
      }
    },
  );

  test.each(['__proto__', 'constructor', 'toString'])(
    'поле %s — нет такого поля',
    (key) => {
      expect(broken((m) => withKey(m.instances.bus, key, 1))).toEqual([
        `instances.bus.${key} — нет такого поля`,
      ]);
      expect(broken((m) => withKey(m, key, 1))).toEqual([
        `${key} — нет такого поля`,
      ]);
    },
  );

  test('needs на constructor без такого имени — отказ', () => {
    expect(
      broken((m) => {
        m.instances.accounts.needs = ['constructor'];
      }),
    ).toHaveLength(1);
  });

  test('все ошибки сразу: форма и правила', () => {
    const errors = broken((m) => {
      delete m.name;
      m.instances.accounts.processes.accounts = ['1'];
      m.instances.accounts.zzz = 1;
      m.instances.accounts.yyy = 1;
      m.instances.bus.needs = ['nowhere'];
    });
    expect(errors).toEqual([
      'name — поле обязательно',
      'instances.accounts.processes.accounts.0 — порт — число, без кавычек',
      'instances.accounts.zzz — нет такого поля',
      'instances.accounts.yyy — нет такого поля',
      'instances.bus.needs — «nowhere» нет ни среди приложений, ни в external',
    ]);
  });

  test('опечатка в title не даёт второй ошибки «название взять неоткуда»', () => {
    expect(
      broken((m) => {
        m.instances.bus = { titel: 'Шина' };
      }),
    ).toEqual(['instances.bus.titel — нет такого поля — похоже на «title»']);
  });
});
