import {
  MAX_CLIENT_TEXT,
  MAX_SERVER_TEXT,
  type PageAdmission,
  PageGate,
  PageHost,
  type PageHostSpec,
  PageSockets,
} from 'dmg-ui/web-ui';
import { cookiesOf } from '../sign-in/attempt';
import { OpenSockets } from '../sign-in/open-sockets';
import { recheckSockets } from '../sign-in/recheck-sockets';
import type { SignIn } from '../sign-in/sign-in.types';
import { signInRoutes } from '../sign-in/sign-in-routes';
import { TelegramEntry } from '../sign-in/telegram-entry';
import type { PageAssets } from './page-assets';
import type { PageFile } from './page-files';
import type { PageInstall } from './page-install';

// Наименьший сервер страницы: берётся в проект файлом, рядом — папка `sign-in`.
// Слушает петлю; домен за прокси называет поле `origin`.

/** Субъект вызывающего в домене продукта. */
type Subject = { readonly uuid: string };

/** Пропуск вкладки: им соединение доказывает, чьё оно. */
export type PagePasses = {
  /** Имя cookie. */
  readonly cookie: string;
  /** `uuid` по пропуску; не узнал — `undefined`. */
  readonly person: (token: string) => Promise<string | undefined>;
  /** Пропуск вкладке без годного; `undefined` — не выдаётся. */
  readonly issue: (request: Request) => Promise<string | undefined>;
};

export type PageServerSpec<U extends Subject> = Pick<
  PageHostSpec<U>,
  | 'app'
  | 'server'
  | 'callers'
  | 'places'
  | 'logger'
  | 'subjectToWire'
  | 'guests'
> & {
  readonly passes: PagePasses;
  /**
   * Настоящий вход: `/_enter…`, `/_me`, `/_leave` и пропуска вошедших.
   * Пропуск ищется сначала здесь, потом в `passes` — там остаются гости. Нет
   * поля — только они.
   */
  readonly signIn?: SignIn;
  /**
   * Свой домен, `https://school.example`: добавляется к источникам и сокетам.
   * Под HTTPS cookie с `Secure`, а имя её начинается с `__Host-`.
   */
  readonly origin?: string;
  readonly assets: PageAssets;
  /** Установка на телефон и «Нет связи»; нет — страница живёт только в браузере. */
  readonly install?: PageInstall;
  readonly title: string;
  /** 0 — свободный порт. */
  readonly port: number;
  /** Отписка реакций приложения и уведомителя. */
  readonly off: () => void | Promise<void>;
};

const ORIGIN_HOSTS = ['127.0.0.1', 'localhost'];
const LOG_SOURCE = 'page-server';

/** Шесть условий привязки сокета — лист `web-channel-wire.md`, раздел 4.4. */
const SOCKET_OPTIONS = {
  maxPayloadLength: 3 * MAX_CLIENT_TEXT,
  backpressureLimit: 3 * MAX_SERVER_TEXT,
  closeOnBackpressureLimit: true,
  sendPings: true,
  idleTimeout: 60,
};

/**
 * Сколько живёт пропуск без входа — 90 дней после последнего открытия. Срок
 * выбирает продукт.
 */
export const PASS_TTL_S = 90 * 24 * 60 * 60;

const NOSNIFF = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

const status = (code: number) =>
  new Response(null, {
    status: code,
    headers: { 'Cache-Control': 'no-store' },
  });

const ready = ({ body, headers }: PageFile) => new Response(body, { headers });

/** Значение cookie: ровно одно вхождение имени — как у `PageGate`. */
const cookieOf = (header: string | null, name: string): string | undefined => {
  const values = cookiesOf(header, name);
  return values.length === 1 ? values[0] : undefined;
};

export const servePage = async <U extends Subject>({
  passes,
  signIn,
  origin: domain,
  assets,
  install,
  title,
  port,
  off,
  ...spec
}: PageServerSpec<U>) => {
  const { logger } = spec;
  // Всё, что годится отказать, — до `Bun.serve`: бросок позже оставил бы порт.
  if (domain !== undefined) {
    new PageGate({ origins: [domain], cookie: passes.cookie });
  }
  if (domain !== undefined && signIn?.telegram !== undefined) {
    throw new Error(
      'signIn.telegram: подставной Telegram не для своего домена — убери поле telegram или origin',
    );
  }
  const secure = domain?.startsWith('https:') === true;
  if (secure && !passes.cookie.startsWith('__Host-')) {
    throw new Error(
      `servePage: под HTTPS имя cookie пропуска начинается с __Host-, а не ${passes.cookie}`,
    );
  }
  const personOf = async (token: string) =>
    signIn?.passes.person(token) ?? passes.person(token);
  const host = new PageHost<U>({ ...spec, tokens: personOf });
  const sockets = new PageSockets({ host, logger });
  const opened = new OpenSockets();
  let gate: PageGate;
  let origins: string[] = [];
  let policy = '';
  // До `Bun.serve`: негодное поле `telegram` — бросок без занятого порта.
  const entry =
    signIn === undefined
      ? undefined
      : new TelegramEntry({
          signIn,
          logger,
          cookie: passes.cookie,
          secure,
          passCookie: (pass, maxAge) => passCookie(pass, maxAge),
          replaced: (hash) => opened.closeReplaced(hash),
          ...(domain === undefined ? {} : { domain }),
          origins: () => origins,
          page: { title, sheet: assets.sheet, theme: assets.theme },
        });

  const passCookie = (value: string, maxAge: number): string =>
    `${passes.cookie}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;

  const kept = (token: string, maxAge: number): Response =>
    new Response(null, {
      status: 204,
      headers: {
        'Cache-Control': 'no-store',
        'Set-Cookie': passCookie(token, maxAge),
      },
    });

  /**
   * Страница одна всем и cookie не ставит: переход с чужого сайта приходит без
   * неё (`SameSite=Strict`), и новый пропуск затёр бы прежний.
   */
  const page = (): Response =>
    new Response(
      `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${Bun.escapeHTML(title)}</title>${install?.head ?? ''}<script>${assets.theme.text}</script><link rel="stylesheet" href="${assets.sheet}"></head><body><script type="module" src="${assets.entry}"></script></body></html>`,
      {
        headers: {
          ...NOSNIFF,
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': policy,
          'Referrer-Policy': 'same-origin',
        },
      },
    );

  /**
   * `POST /_guest` — его шлёт сама страница: пропуск тому, у кого нет годного,
   * годному — тот же на новый срок; не выдан — 403. Вошедшему продлевает и
   * запись на сервере; вышедшего не оживляет — записи уже нет. Источник
   * проверяется до cookie: чужая форма приходит без неё, и выданный ей пропуск
   * затёр бы пропуск человека.
   */
  const guest = async (request: Request): Promise<Response> => {
    const admitted = gate.admit(request.headers);
    if (!admitted.ok && admitted.error === 'origin') return status(403);
    const token = cookieOf(request.headers.get('cookie'), passes.cookie);
    if (token !== undefined && signIn?.passes.person(token) !== undefined) {
      signIn.passes.renew(token);
      return kept(token, signIn.passes.ttlS);
    }
    const known =
      token !== undefined && (await passes.person(token)) !== undefined;
    const pass = known ? token : await passes.issue(request);
    return pass === undefined ? status(403) : kept(pass, PASS_TTL_S);
  };

  /**
   * `GET /_me` — кто за cookie; cookie не ставит. Сбой хранилища — 500, а не
   * «никто»: иначе клиент взял бы гостевой пропуск поверх своего.
   */
  const me = async (request: Request, { passes: own }: SignIn) => {
    const token = cookieOf(request.headers.get('cookie'), passes.cookie);
    const person = token === undefined ? undefined : own.person(token);
    const visitor =
      token === undefined || person !== undefined
        ? undefined
        : await passes.person(token);
    return Response.json(
      person !== undefined
        ? { who: 'user', uuid: person }
        : visitor !== undefined
          ? { who: 'guest', uuid: visitor }
          : { who: 'none' },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  };

  const routes =
    signIn === undefined || entry === undefined
      ? undefined
      : signInRoutes({
          entry,
          passes: signIn.passes,
          cookie: passes.cookie,
          passCookie,
          opened,
          gate: () => gate,
          origins: () => origins,
          logger,
          source: LOG_SOURCE,
        });

  const server = Bun.serve<PageAdmission>({
    hostname: '127.0.0.1',
    port,
    // Тело запроса странице не нужно.
    maxRequestBodySize: 1024,
    fetch(request, bound) {
      const { pathname } = new URL(request.url);
      if (pathname === '/_guest' && request.method === 'POST') {
        return guest(request);
      }
      const signed = routes?.(request, bound);
      if (signed !== undefined) return signed;
      if (
        signIn !== undefined &&
        pathname === '/_me' &&
        request.method === 'GET'
      ) {
        return me(request, signIn);
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return status(405);
      }
      if (pathname === '/_socket') {
        const admitted = gate.admit(request.headers);
        if (!admitted.ok) {
          logger.warn(LOG_SOURCE, 'запрос соединения отклонён');
          return status(403);
        }
        return bound.upgrade(request, { data: admitted.value })
          ? undefined
          : status(400);
      }
      const file = assets.files.get(pathname) ?? install?.files.get(pathname);
      if (file !== undefined) return ready(file);
      if (pathname === '/favicon.ico') return status(204);
      if (pathname.startsWith('/_')) return status(404);
      return page();
    },
    // Текст броска в лог и ответ не идёт: в нём бывают пропуск и заголовки.
    error: () => {
      logger.error(LOG_SOURCE, 'сбой обработки запроса');
      return status(500);
    },
    websocket: {
      ...SOCKET_OPTIONS,
      // Лямбдами; `close` обязателен: освобождает доставку и подписки.
      open: (socket) => {
        // Первой строкой: соединение, что ещё идёт, выход тоже закроет.
        opened.add(socket.data.token, socket);
        return sockets.open(socket);
      },
      message: (socket, data) => sockets.message(socket, data),
      close: (socket) => {
        opened.delete(socket.data.token, socket);
        return sockets.close(socket);
      },
    },
  });

  const bound = server.port ?? port;
  origins = [
    ...(domain === undefined ? [] : [domain]),
    ...ORIGIN_HOSTS.map((name) => `http://${name}:${bound}`),
  ];
  // Порт известен только теперь; до первого запроса `await` нет.
  gate = new PageGate({ origins, cookie: passes.cookie });
  policy = [
    "default-src 'none'",
    `script-src 'self' ${assets.theme.hash}`,
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    `connect-src 'self' ${origins.map((origin) => origin.replace('http', 'ws')).join(' ')}`,
    `form-action ${entry?.formAction ?? "'self'"}`,
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

  let stopping: Promise<void> | undefined;
  /** Сначала вход, потом реакции: пришедшее после не исполняется. */
  const stop = (): Promise<void> => {
    stopping ??= (async () => {
      opened.stop();
      const closed = server.stop(true);
      await off();
      await closed;
    })();
    return stopping;
  };

  /** После `passes.forgetPerson(uuid)` или отзыва у приложения. */
  const recheck = (): Promise<void> =>
    recheckSockets(opened, personOf, logger, LOG_SOURCE);

  return { host, port: bound, origins, stop, recheck };
};
