// Проба глухой линии (D-UI-265): Chrome — DeafProxy — сервер учебного приложения.
// flock /home/nur/.cache/heavy-run.lock bun run.ts <каталог клона dmg-ui> [случаи] < /dev/null
// Клон — с `bun install`; код клона не правится. Случаи: press down wake wake2 again frozen frozen-real idle tab long slow cold live
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DeafProxy } from './deaf-proxy';

const root = resolve(process.argv[2] ?? '.');
const cases = process.argv.slice(3);
const wants = (name: string) => cases.length === 0 || cases.includes(name);
const { Browser } = await import(join(root, 'browser/browser.ts'));
const { ExampleWebAppFixture } = await import(join(root, 'browser/example-web-app.fixture.ts'));
const { setValue } = await import(join(root, 'browser/example-web.probes.ts'));
const { region, unfoldNew, follow } = await import(join(root, 'browser/example-web-app.probes.ts'));
const { WEB_PATHS } = await import(join(root, 'packages/example/src/runners/web/common/web.const.ts'));

const TITLE = `${region('main')} form[data-form="create"] input[name="title"]`;
const SEND = `${region('main')} form[data-form="create"] button[type="submit"]`;
const listed = (title: string) =>
  `document.querySelector('${region('main')}')?.textContent.includes(${JSON.stringify(title)})`;

/** До скриптов страницы: журнал кадров и строк, что появились и ушли. */
const RECORD = `(() => {
  const t0 = Date.now();
  const w = window;
  w.__frames = []; w.__lines = []; w.__sockets = [];
  const at = () => Date.now();
  w.WebSocket = class extends WebSocket {
    constructor(...args) {
      super(...args);
      const n = w.__sockets.push(this);
      w.__frames.push({ at: at(), n, way: 'open?' });
      this.addEventListener('message', (e) => {
        let kind = '?'; try { kind = JSON.parse(e.data).kind; } catch {}
        w.__frames.push({ at: at(), n, way: 'in', kind, size: String(e.data).length });
      });
      this.addEventListener('close', (e) => w.__frames.push({ at: at(), n, way: 'closed', kind: String(e.code) }));
      const send = this.send.bind(this);
      this.send = (text) => {
        let kind = '?'; try { kind = JSON.parse(text).kind; } catch {}
        w.__frames.push({ at: at(), n, way: 'out', kind, size: text.length });
        send(text);
      };
      const close = this.close.bind(this);
      this.close = (...a) => { w.__frames.push({ at: at(), n, way: 'close()' }); close(...a); };
    }
  };
  let seen = [];
  const look = () => {
    if (!document.body) return;
    const now = document.body.innerText.split('\\n').map((l) => l.trim()).filter(Boolean);
    for (const l of now) if (!seen.includes(l)) w.__lines.push({ at: at(), sign: '+', l });
    for (const l of seen) if (!now.includes(l)) w.__lines.push({ at: at(), sign: '-', l });
    seen = now;
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
})()`;

const stops: (() => Promise<void> | void)[] = [];
const say = (...parts: unknown[]) => console.log(...parts);
const sec = (ms: number) => (ms / 1000).toFixed(2);

const world = async (setup: { delayMs?: number } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'deaf-line-'));
  stops.push(() => rmSync(dir, { recursive: true, force: true }));
  const fixture = await ExampleWebAppFixture.start(dir, setup);
  stops.push(() => fixture.stop());
  const proxy = await DeafProxy.start(Number(new URL(fixture.origin).port));
  stops.push(() => proxy.stop());
  return { fixture, proxy };
};
type World = Awaited<ReturnType<typeof world>>;

const browser = await Browser.launch();

const enter = async (page: any, origin: string) => {
  await page.view({ width: 1280, height: 800, theme: 'light' });
  await page.goto(origin);
  await page.clickToLoad('form[action="/_enter/anna"] button');
  await page.waitFor(TITLE, 60_000);
};

/** Вкладка через прокси: вошёл, одна задача есть, форма раскрыта. */
const tab = async (w: World) => {
  const page = await browser.newPage();
  await page.beforeLoad(RECORD);
  await enter(page, w.proxy.origin);
  await setValue(page, TITLE, 'Первая');
  await page.click(SEND);
  await page.waitUntil(listed('Первая'), 30_000);
  await unfoldNew(page);
  return page;
};

/** Соседнее соединение того же человека — мимо прокси, без вкладки. */
const near = async (w: World, key = 'anna') => {
  const entered = await fetch(`${w.fixture.origin}/_enter/${key}`, {
    method: 'POST', headers: { Origin: w.fixture.origin }, redirect: 'manual',
  });
  const cookie = (entered.headers.get('set-cookie') ?? '').split(';')[0]!;
  const ws = new WebSocket(`${w.fixture.origin.replace('http', 'ws')}${WEB_PATHS.socket}`, {
    headers: { Origin: w.fixture.origin, Cookie: cookie },
  } as never);
  stops.push(() => ws.close());
  const waiting = new Map<string, (m: any) => void>();
  const hello = Promise.withResolvers<void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.kind === 'hello') hello.resolve();
    waiting.get(m.id)?.(m);
  };
  await hello.promise;
  let n = 0;
  return (uc: string, input: unknown) => {
    n += 1;
    const id = `n${n}`;
    const got = new Promise<any>((done) => waiting.set(id, done));
    ws.send(JSON.stringify({ kind: 'call', id, call: { module: 'todo', uc, input, requestId: `near-${n}` } }));
    return got;
  };
};

const story = async (page: any, from: number, quiet = false) => {
  const { frames, lines, vis } = await page.evaluate(
    `({ frames: window.__frames, lines: window.__lines, vis: document.visibilityState })`,
  );
  say(`   видимость вкладки: ${vis}`);
  const all = [
    ...frames.map((f: any) => ({ at: f.at, text: `[сокет ${f.n}] ${f.way} ${f.kind ?? ''} ${f.size ?? ''}` })),
    ...lines.map((l: any) => ({ at: l.at, text: `    ${l.sign} «${l.l}»` })),
  ].filter((e) => e.at >= from).sort((a, b) => a.at - b.at);
  if (!quiet) for (const e of all) say(`   ${sec(e.at - from).padStart(7)} с  ${e.text}`);
  return { frames: frames as any[], lines: lines as any[] };
};

const titles = async (call: Awaited<ReturnType<typeof near>>) => {
  const m = await call('listTasks', {});
  return JSON.stringify(m.result).match(/"title":"[^"]*"/g) ?? [];
};

const run = async (name: string, body: () => Promise<void>) => {
  if (!wants(name)) return;
  say(`\n=== ${name}`);
  try {
    await body();
  } catch (error) {
    say(`!!! ${name}: ${error instanceof Error ? error.message.slice(0, 600) : error}`);
  } finally {
    for (const stop of stops.splice(0).reverse()) await stop();
  }
};

const pressing = (way: 'both' | 'down') => async () => {
  const w = await world();
  const call = await near(w);
  const page = await tab(w);
  await setValue(page, TITLE, 'Набранное');
  await Bun.sleep(1_500);
  const t0 = Date.now();
  say(`   оглохло соединений: ${w.proxy.deafen(way)} (${way})`);
  await page.mouseClick(SEND);
  await Bun.sleep(3_000);
  await page.mouseClick(SEND).catch((e: Error) => say('   второе нажатие:', e.message));
  await page.waitUntil(`window.__sockets.length > 1`, 60_000);
  await Bun.sleep(2_500);
  await story(page, t0);
  say('   в данных:', (await titles(call)).join(' '), '| сокетов', w.proxy.sockets);
  say('   поле:', await page.evaluate(`document.querySelector('${TITLE}')?.value`));
  say('   main:', (await page.evaluate(`document.querySelector('${region('main')}').innerText`)).replace(/\n+/g, ' | '));
};

await run('press', pressing('both'));
await run('down', pressing('down'));

/** Щелчок, которым обнаружен обрыв: линия глуха, `Date.now` ушёл на час, таймеры стояли. */
await run('wake', async () => {
  const w = await world();
  const call = await near(w);
  const page = await tab(w);
  const sleep = async () => {
    await Bun.sleep(300);
    w.proxy.deafen();
    await page.evaluate(`(() => { const now = Date.now; Date.now = () => now() + 3_600_000; window.__shift = (window.__shift ?? 0) + 3_600_000; })()`);
  };
  const LIVE = `[...document.querySelectorAll('${region('main')} .app-shown button, ${region('main')}.app-shown button, .app-shown ${region('main')} button')].filter((b) => b.getClientRects().length > 0 && b.getAttribute('aria-disabled') !== 'true')`;
  const after = async (what: string, t0: number) => {
    const words = 'Нажатое без неё не отправлено';
    const said = await page.waitUntil(`document.body.innerText.includes('${words}')`, 6_000).then(() => true, () => false);
    await Bun.sleep(700);
    const from = t0 + (await page.evaluate(`window.__shift`));
    const { frames, lines } = await page.evaluate(`({ frames: window.__frames, lines: window.__lines })`);
    say(`   ${what}: «не отправлено» ${said ? 'ДА' : 'нет'}; сокетов ${w.proxy.sockets}`);
    say('      кадры:', frames.filter((f: any) => f.at >= from && f.way !== 'in').map((f: any) => `${sec(f.at - from)} ${f.n}:${f.way} ${f.kind ?? ''}`).join(', '));
    say('      строки:', lines.filter((l: any) => l.at >= from).map((l: any) => `${sec(l.at - from)}${l.sign}«${l.l}»`).join(' ').slice(0, 900));
  };
  // Svelte: Enter в поле — щелчок по кнопке порождает браузер.
  await setValue(page, TITLE, 'Клавишей');
  await page.evaluate(`document.querySelector('${TITLE}').focus()`);
  await sleep();
  let t0 = Date.now();
  await page.press('Enter');
  await after('Svelte, Enter в поле', t0);
  for (const path of ['/profile', '/user', '/']) {
    await page.goto(`${w.proxy.origin}${path}`).catch((e: Error) => say(path, e.message));
    await Bun.sleep(1_500);
    const names = await page.evaluate(`${LIVE}.map((b) => b.innerText.trim())`);
    say(`   ${path} кнопки:`, JSON.stringify(names));
    for (let n = 0; n < Math.min(names.length, 3); n += 1) {
      const name = await page.evaluate(`(() => { document.querySelectorAll('[data-probe]').forEach((b) => b.removeAttribute('data-probe')); const b = ${LIVE}[${n}]; b?.setAttribute('data-probe', ''); return b?.innerText.trim(); })()`);
      if (name === undefined) break;
      await sleep();
      t0 = Date.now();
      await page.mouseClick('[data-probe]');
      await after(`${path} «${name}»`, t0);
    }
  }
  await page.goto(`${w.proxy.origin}/announcements`);
  await page.waitFor(`${region('main')} form button`, 10_000);
  const field = `${region('main')} form :is(input, textarea)`;
  await setValue(page, field, 'Объявление');
  await sleep();
  t0 = Date.now();
  await page.mouseClick(`${region('main')} form button`);
  await after('без фреймворка, щелчок', t0);
  say('      поле:', await page.evaluate(`document.querySelector('${field}')?.value`));
  await page.evaluate(`document.querySelector('${field}').focus()`);
  await sleep();
  t0 = Date.now();
  await page.press('Enter');
  await after('без фреймворка, Enter', t0);
  await sleep();
  t0 = Date.now();
  await follow(page, '/assigned');
  await after('ссылка меню', t0);
  say('      адрес:', await page.url(), (await page.evaluate(`document.querySelector('${region('main')}').innerText`)).replace(/\n+/g, ' | ').slice(0, 200));
  say('   в данных:', (await titles(call)).join(' '));
});

/** Сон и один повод: каждый случай на своём сервере — предел 8 соединений не мешает. */
await run('wake2', async () => {
  for (const what of ['plain Enter', 'link', 'check', 'slowback'] as const) {
    const w = await world();
    const call = await near(w);
    const page = await tab(w);
    if (what === 'plain Enter') {
      await follow(page, '/announcements');
      const field = `${region('main')} form :is(input, textarea)`;
      await page.waitFor(field, 10_000);
      await setValue(page, field, 'Объявление');
      await page.evaluate(`document.querySelector('${field}').focus()`);
      say('   поле в фокусе:', await page.evaluate(`document.activeElement?.tagName + ' ' + document.activeElement?.type`));
    }
    if (what === 'check') {
      // Сначала прерванное действие, потом сон и «Проверить».
      await setValue(page, TITLE, 'Прерванная');
      await Bun.sleep(300);
      w.proxy.deafen();
      await page.mouseClick(SEND);
      await page.waitUntil(`document.body.innerText.includes('могла записаться')`, 20_000);
    }
    await Bun.sleep(500);
    w.proxy.deafen();
    await page.evaluate(`(() => { const now = Date.now; Date.now = () => now() + 3_600_000; })()`);
    const t0 = Date.now() + 3_600_000;
    if (what === 'plain Enter') await page.press('Enter');
    if (what === 'link') await page.mouseClick('nav a[href="/assigned"]');
    if (what === 'check') await page.evaluate(`[...document.querySelectorAll('${region('main')} button')].find((b) => b.textContent.trim() === 'Проверить').click()`);
    if (what === 'slowback') {
      // Возврат: связь есть, но ответ сервера идёт 5 КБ/с.
      w.proxy.slow(5_000);
      await page.evaluate(`document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))`);
    }
    await Bun.sleep(3_000);
    say(`   --- ${what}`);
    await story(page, t0 - 20);
    say('   адрес:', await page.url(), '| main:', (await page.evaluate(`document.querySelector('${region('main')}').innerText`)).replace(/\n+/g, ' | ').slice(0, 220));
    say('   в данных:', (await titles(call)).join(' '), '| сокетов', w.proxy.sockets);
  }
});

/** Ответ на запись потерян, человек нажал ещё раз то же самое. */
await run('again', async () => {
  const w = await world();
  const call = await near(w);
  const page = await tab(w);
  await setValue(page, TITLE, 'Дважды');
  await Bun.sleep(500);
  w.proxy.deafen('down');
  await page.mouseClick(SEND);
  await page.waitUntil(`document.body.innerText.includes('могла записаться')`, 20_000);
  await Bun.sleep(500);
  say('   после обрыва:', (await titles(call)).join(' '));
  await page.mouseClick(SEND);
  await Bun.sleep(2_000);
  say('   после второго нажатия:', (await titles(call)).join(' '));
  say('   main:', (await page.evaluate(`document.querySelector('${region('main')}').innerText`)).replace(/\n+/g, ' | ').slice(0, 300));
});

/** Живая вкладка замерла в фоне (телефон в кармане), за это время пришло уведомление. */
await run(cases.includes('frozen-real') ? 'frozen-real' : 'frozen', async () => {
  // Последний — без подмены часов: вкладка правда стоит 130 с.
  for (const [shift, real] of [[60_000, 0], [3_600_000, 0], [0, 130_000]] as const) {
    if (cases.includes('frozen-real') && real === 0) continue;
    const w = await world();
    const boris = await near(w, 'boris');
    const page = await tab(w);
    await page.evaluate(`(() => {
      const note = (kind) => window.__frames.push({ at: Date.now(), n: '-', way: 'событие', kind });
      document.addEventListener('visibilitychange', () => note(document.visibilityState), true);
      document.addEventListener('freeze', () => note('freeze'), true);
      document.addEventListener('resume', () => note('resume'), true);
    })()`);
    const front = await browser.newPage();
    await front.goto('about:blank');
    await Bun.sleep(500);
    const { connection, sessionId } = page as any;
    const life = (state: string) => connection.send('Page.setWebLifecycleState', { state }, sessionId);
    const { targetInfo } = await connection.send('Target.getTargetInfo', undefined, sessionId);
    // Сколько прошло во сне: таймеры и так замрут, а часы уйдут.
    await page.evaluate(`(() => { const now = Date.now; Date.now = () => now() + ${shift}; })()`);
    const t0 = Date.now() + shift;
    await life('frozen');
    await Bun.sleep(real);
    const made = await boris('createTask', { title: 'Поручение' });
    const id = made.result?.value?.uuid ?? made.result?.value?.taskId ?? made.result?.value;
    const gave = await boris('assignTask', { taskId: id, assigneeId: '00000000-0000-4000-8000-000000000001' });
    say(`   сон ${sec(shift || real)} с; закрытий ${w.proxy.closedAt.length}; поручено ok=${gave.result?.ok} ${gave.result?.ok ? '' : JSON.stringify([made, gave]).slice(0, 400)}`);
    await Bun.sleep(2_000);
    // Видимую вкладку Chrome оживляет сам: порядок событий и кадров — его.
    await connection.send('Target.activateTarget', { targetId: targetInfo.targetId });
    await Bun.sleep(4_000);
    await story(page, t0 - 50);
    say(`   >>> о поручении на странице: ${await page.evaluate(`/поруч|назнач/i.test([...document.querySelectorAll('[data-notice], [role=status], .app-note, .app-bar')].map((e) => e.innerText).join(' '))`)}; сокетов ${w.proxy.sockets}`);
  }
});

await run('idle', async () => {
  // Два раза: оглохла сразу после кадра и через 15 с тишины.
  for (const quiet of [0, 15_000]) {
    const w = await world();
    const call = await near(w);
    const page = await tab(w);
    await Bun.sleep(1_000 + quiet);
    const t0 = Date.now();
    w.proxy.deafen();
    const made = await call('createTask', { title: 'Из соседней' });
    const t1 = Date.now();
    say(`   тишина до глухоты ${sec(quiet)} с; запись соседа ok=${made.result?.ok}`);
    await page.waitUntil(listed('Из соседней'), 90_000);
    say(`   >>> новое видно через ${sec(Date.now() - t1)} с после записи, ${sec(Date.now() - t0)} с после глухоты`);
    await story(page, t0);
    say('   сокетов', w.proxy.sockets);
  }
});

await run('tab', async () => {
  // Сосед — настоящая вкладка; первая при этом скрыта.
  const w = await world();
  const page = await tab(w);
  const other = await browser.newPage();
  await other.goto(w.fixture.origin);
  await other.waitFor(TITLE, 30_000);
  await unfoldNew(other);
  await Bun.sleep(1_000);
  const t0 = Date.now();
  w.proxy.deafen();
  await setValue(other, TITLE, 'Из вкладки');
  await other.mouseClick(SEND);
  await other.waitUntil(listed('Из вкладки'), 10_000);
  const t1 = Date.now();
  await page.waitUntil(listed('Из вкладки'), 90_000);
  say(`   >>> новое видно через ${sec(Date.now() - t1)} с после записи, ${sec(Date.now() - t0)} с после глухоты`);
  await story(page, t0);
});

await run('long', async () => {
  // Действие 25 с на живой линии: обрывов быть не должно.
  const w = await world({ delayMs: 25_000 });
  const page = await browser.newPage();
  await page.beforeLoad(RECORD);
  await enter(page, w.proxy.origin);
  await setValue(page, TITLE, 'Долгое');
  const t0 = Date.now();
  await page.mouseClick(SEND);
  await Bun.sleep(12_000);
  await page.mouseClick(SEND);
  await page.waitUntil(listed('Долгое'), 60_000);
  await story(page, t0);
  say('   сокетов', w.proxy.sockets);
});

const SCREENS = ['/assigned', '/profile', '/announcements', '/'];

const wander = async (page: any, w: World, t0: number) => {
  for (const path of SCREENS) {
    const t = Date.now();
    await follow(page, path).catch((e: Error) => say(`   ${path}: ${e.message}`));
    await page.waitUntil(`location.pathname === ${JSON.stringify(path)}`, 60_000).catch(() => {});
    await Bun.sleep(6_000);
    say(`   ${path}: сокетов ${w.proxy.sockets}, прошло ${sec(Date.now() - t0)} с, main: ${(await page.evaluate(`document.querySelector('${region('main')}')?.innerText ?? ''`)).replace(/\n+/g, ' | ').slice(0, 160)}`);
    void t;
  }
};

await run('slow', async () => {
  const w = await world();
  const page = await tab(w);
  w.proxy.slow(5_000);
  const t0 = Date.now();
  await wander(page, w, t0);
  await setValue(page, TITLE, 'По медленной');
  await page.mouseClick(SEND);
  await page.waitUntil(listed('По медленной'), 60_000).catch((e: Error) => say('  ', e.message.slice(0, 200)));
  say(`   сокетов ${w.proxy.sockets}; самые большие кадры:`);
  const { frames, lines } = await story(page, t0, true);
  for (const f of frames.filter((f) => f.way === 'in').sort((a, b) => b.size - a.size).slice(0, 5)) say(`   ${f.kind} ${f.size}`);
  say('   о связи:', JSON.stringify(lines.filter((l) => /связ|соедин|записаться/i.test(l.l)).map((l) => l.l)));
});

await run('cold', async () => {
  // Первая загрузка по 5 КБ/с: код разделов едет рядом с сокетом.
  const w = await world();
  const page = await browser.newPage();
  await page.beforeLoad(RECORD);
  w.proxy.slow(5_000);
  const t0 = Date.now();
  await page.view({ width: 1280, height: 800, theme: 'light' });
  await page.goto(w.proxy.origin);
  say(`   страница загружена за ${sec(Date.now() - t0)} с`);
  await page.waitFor(`${region('main')} h1`, 120_000);
  say(`   экран показан за ${sec(Date.now() - t0)} с`);
  await wander(page, w, t0);
  const { frames, lines } = await story(page, t0, true);
  say(`   сокетов ${w.proxy.sockets}`, JSON.stringify(frames.filter((f) => f.way !== 'in').map((f) => `${sec(f.at - t0)} ${f.n} ${f.way} ${f.kind ?? ''}`)));
  say('   о связи:', JSON.stringify(lines.filter((l) => /связ|соедин|записаться/i.test(l.l)).map((l) => `${sec(l.at - t0)} ${l.sign}${l.l}`)));
});

await run('live', async () => {
  const w = await world();
  const page = await tab(w);
  const t0 = Date.now();
  await Bun.sleep(125_000);
  const { frames } = await story(page, t0);
  say(`   >>> за ${sec(Date.now() - t0)} с: сокетов ${w.proxy.sockets}, закрытий ${w.proxy.closedAt.length}, ping ${frames.filter((f) => f.at > t0 && f.kind === 'ping').length}, pong ${frames.filter((f) => f.at > t0 && f.kind === 'pong').length}`);
});

await browser.close();
say('\nготово');
process.exit(0);
