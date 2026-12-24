import { Aggregate } from '#core/domain/aggregate/aggregate';
import { AggregateDef } from '#core/domain/aggregate/aggregate-def';
import { ok, type Result } from '#core/kernel/result/result';
import type { Timestamp } from '#core/kernel/time/timestamp';
import { TalkState } from './talk.state';

export const TalkArDef = AggregateDef.define({
  name: 'talk',
  label: 'Разговор',
  description:
    'Разговор человека с агентом: по нему агент понимает следующий вопрос.',
  state: TalkState,
  events: {},
  errors: {},
});

/** Один вопрос разговора с ответом. */
export type Turn = TalkState['turns'][number];

/** Через сколько после последнего хода разговор забыт. */
export const TALK_TTL_MS = 86_400_000;

/** Разговор человека с агентом; он у человека один, поэтому `uuid` — владелец. */
export class TalkAr extends Aggregate<typeof TalkArDef> {
  private constructor(state: TalkState) {
    super(TalkArDef, state);
  }

  static create(
    input: { readonly ownerId: string },
    at: Timestamp,
  ): Result<TalkAr, never> {
    return ok(
      new TalkAr({
        ...TalkAr.newState(input.ownerId, at),
        ownerId: input.ownerId,
        turns: [],
      }),
    );
  }

  static restore(snapshot: TalkState): TalkAr {
    return new TalkAr(snapshot);
  }

  get turns(): readonly Turn[] {
    return structuredClone(this.state.turns);
  }

  /** Срок разговора вышел: последний ход — `TALK_TTL_MS` назад или раньше. */
  expired(at: Timestamp): boolean {
    const last = this.state.turns.at(-1);
    return last !== undefined && at - last.at >= TALK_TTL_MS;
  }

  /** Новый ход; остаются последние `keep`. */
  add(turn: Turn, keep: number): Result<void, never> {
    return this.change(turn.at, (draft) => {
      draft.turns = [...draft.turns, turn].slice(-keep);
      return ok();
    });
  }

  /**
   * Стирает тексты разговора. Версия растёт и у пустого: ответ, который ещё
   * идёт в законченный разговор, не запишется.
   */
  forget(at: Timestamp): Result<void, never> {
    return this.change(at, (draft) => {
      draft.turns = [];
      return ok();
    });
  }
}
