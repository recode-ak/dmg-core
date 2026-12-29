import { CoreErrors } from 'dmg-core';
import type { AppGiven, PageRegionName, PageViewState } from '../index';

/** Что стоит на месте области: вид модуля или слова каркаса вместо него. */
export type RegionPlace =
  | {
      readonly kind:
        | 'shown'
        | 'loading'
        | 'waiting'
        | 'signIn'
        | 'failed'
        | 'absent'
        | 'closed';
    }
  | {
      readonly kind: 'refused';
      /** Отказ — заголовком: заметка об исходе прежнего действия его не заменяет. */
      readonly text: string;
      readonly note?: string;
      /** Чтение не ответило: рядом «Повторить». */
      readonly retry?: true;
    };

/**
 * Состояние области → место. Правила — сверху вниз.
 * @see ./region-place.test.ts
 */
export const regionPlace = (
  region: PageRegionName,
  state: PageViewState,
  /** `left` — показанный экран ушёл с заметкой: это не сбой. */
  about: {
    readonly link: AppGiven['link'];
    readonly guest: boolean;
    readonly left: boolean;
  },
): RegionPlace => {
  const { status, note, view } = state;
  if (status === 'ready') return { kind: 'shown' };
  const { refusal } = view ?? {};
  // Чтение, прерванное обрывом, ядро отдаёт дефектом сервера: это не отказ
  // приложения — область ещё не загружена и идёт в последние правила.
  const cut =
    state.stale === 'offline' &&
    refusal?.code === CoreErrors.SERVER_INTERNAL.code;
  if (status === 'refused' && !cut) {
    if (about.guest && refusal?.code === CoreErrors.UNAUTHORIZED.code) {
      return { kind: 'signIn' };
    }
    const text = refusal?.text ?? note ?? '';
    return {
      kind: 'refused',
      text,
      ...(note === undefined || note === text ? {} : { note }),
      ...(state.failed ? { retry: true } : {}),
    };
  }
  if (status === 'empty' && state.failed) return { kind: 'failed' };
  if (status === 'empty' && note !== undefined && !about.left) {
    return { kind: 'absent' };
  }
  // `main` пуста без заметки — только до первого адреса.
  if (status === 'empty' && region !== 'main') return { kind: 'closed' };
  if (about.link === 'signed-out') return { kind: 'signIn' };
  return { kind: about.link === 'offline' ? 'waiting' : 'loading' };
};
