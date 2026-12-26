import type { Logger } from '../context';
import { FeedError } from './feed-error';
import { FEED_SILENT_MS } from './limits';

/** Источник записей шины в логе. */
export const FEED_SOURCE = 'feed';

/** Почему издателя нет на связи: код провода и слова. */
export const ABSENT = {
  unknown: 'ещё не подключался к шине',
  stopped: 'остановлен',
  silent: 'молчит',
} as const;

/** Код причины по её словам; чужие слова по сети не идут. */
export function absentOf(reason: string): string | undefined {
  return Object.entries(ABSENT).find(([, words]) => words === reason)?.[0];
}

/** Что шина помнит об издателе. */
export type Presence = {
  /** Последний впервые встреченный запуск. */
  readonly run: string;
  readonly mark: number;
  /** Время последней отметки. */
  readonly at: number;
  /** Попрощался и с тех пор не отмечался. */
  readonly gone: boolean;
};

/**
 * Отметка партией. `known` — запуск уже встречался. `twice` — отметился прежний
 * запуск. `undefined` — не отметка: прощается не текущий.
 */
export function signed(
  prior: Presence | undefined,
  sign: {
    readonly run: string;
    readonly known: boolean;
    readonly bye: boolean;
    readonly now: number;
  },
): { presence: Presence; twice: boolean } | undefined {
  const { run, known, bye: gone, now: at } = sign;
  if (prior === undefined) {
    return { presence: { run, mark: 1, at, gone }, twice: false };
  }
  // Новый запуск становится текущим, прежний им снова не станет.
  const other = run !== prior.run;
  if (other && gone) return undefined;
  const twice = other && known;
  const mark = prior.mark + 1;
  return {
    presence: { run: twice ? prior.run : run, mark, at, gone },
    twice,
  };
}

/**
 * Издатель на связи — он сам, нет — причина отказа. `since` — раньше этого
 * молчание не считается: шина сама ещё не слушала. Время из будущего дальше
 * срока — часы перевели назад: оно не доказывает ничего.
 */
export function onAir(
  presence: Presence | undefined,
  now: number,
  since = Number.NEGATIVE_INFINITY,
): Presence | string {
  if (presence === undefined) return ABSENT.unknown;
  if (presence.gone) return ABSENT.stopped;
  const recent = (at: number) => Math.abs(now - at) <= FEED_SILENT_MS;
  if (!recent(presence.at) && !recent(since)) return ABSENT.silent;
  return presence;
}

/** Имя читателя: не пустое и не сам издатель. */
export function checkReader(publisher: string, app: string): void {
  if (app === '') throw new FeedError('setup', 'имя читателя пусто');
  if (app === publisher) {
    throw new FeedError('setup', `${app} читает сам себя`);
  }
}

/** Предупреждения шины: каждое — раз на имя за жизнь экземпляра. */
export class FeedWarnings {
  private readonly twiceSaid = new Set<string>();
  private readonly strangers = new Set<string>();

  constructor(private readonly logger?: Logger) {}

  twice(publisher: string): void {
    this.once(
      this.twiceSaid,
      publisher,
      `Издатель ${publisher}: отмечаются два отправителя`,
      { publisher },
    );
  }

  /** Адресат, который не писал и не читал. */
  stranger(app: string): void {
    this.once(
      this.strangers,
      app,
      `Приложение ${app} ещё не подключалось; проверьте имя`,
      { app },
    );
  }

  private once(
    said: Set<string>,
    name: string,
    message: string,
    meta: Record<string, unknown>,
  ): void {
    if (said.has(name)) return;
    said.add(name);
    this.logger?.warn(FEED_SOURCE, message, meta);
  }
}
