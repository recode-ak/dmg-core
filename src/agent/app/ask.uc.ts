import type { UnitOfWork } from '#core/app/uow/unit-of-work';
import {
  type ParsedInputOf,
  UseCaseFromDef,
} from '#core/app/use-case/use-case-from-def';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import { ok } from '#core/kernel/result/result';
import type { Trace } from '#core/kernel/trace/trace';
import type { AgentModuleDef } from '../agent.module';
import { TalkAr } from '../talk/talk.ar';
import { AskUcDef } from '../talk/uc/ask.uc';
import type { AgentModuleDeps } from './create-agent-module';
import { exchange } from './exchange';
import { ownerId } from './owner';

type Loaded = { readonly talk: TalkAr | undefined };

/** Ходов разговора, которые помнит агент, если продукт не задал. */
const HISTORY = 10;

export class AskUc<U extends Identified> extends UseCaseFromDef<
  typeof AskUcDef,
  AgentModuleDeps<U>,
  Loaded,
  U
> {
  constructor(deps: AgentModuleDeps<U>, module: typeof AgentModuleDef) {
    super(AskUcDef, deps, module);
  }

  /**
   * Разговор читается до обмена: изменится, пока шёл ответ, —
   * `VERSION_CONFLICT`.
   */
  protected async load(_: unknown, caller: Caller<U>) {
    const owner = ownerId(this.subject(caller).uuid);
    return ok({ talk: await this.resolve.talks.findById(owner) });
  }

  protected async execute(
    { text, fresh }: ParsedInputOf<typeof AskUcDef>,
    { talk }: Loaded,
    uow: UnitOfWork,
    caller: Caller<U>,
    trace: Trace,
  ) {
    const keep = this.resolve.limits?.history ?? HISTORY;
    const owner = ownerId(this.subject(caller).uuid);
    const at = this.now();
    // Забывается при любом итоге.
    if (fresh) talk?.forget(at);
    const answer = await exchange(this.resolve, {
      text,
      history: talk?.turns.slice(-keep) ?? [],
      askedBy: owner,
      caller,
      trace,
    });
    // Неудача хода не добавляет.
    let kept = talk;
    if (answer !== undefined) {
      if (kept === undefined) {
        const created = TalkAr.create({ ownerId: owner }, at);
        if (!created.ok) return created;
        kept = created.value;
      }
      const { place } = answer;
      kept.add(
        {
          question: text,
          answer: answer.text,
          ...(place === undefined ? {} : { place }),
          at,
        },
        keep,
      );
    }
    if (kept !== undefined) uow.register(kept, this.resolve.talks);
    const outcome = answer === undefined ? 'failed' : 'answered';
    return ok({ outcome } as const);
  }
}
