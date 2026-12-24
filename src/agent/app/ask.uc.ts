import type { UnitOfWork } from '#core/app/uow/unit-of-work';
import {
  type ParsedInputOf,
  UseCaseFromDef,
} from '#core/app/use-case/use-case-from-def';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import { ok } from '#core/kernel/result/result';
import type { Trace } from '#core/kernel/trace/trace';
import type { AgentModuleDef } from '../agent.module';
import { QuestionAr } from '../question/question.ar';
import { TalkAr } from '../talk/talk.ar';
import { AskUcDef } from '../talk/uc/ask.uc';
import type { AgentModuleDeps } from './create-agent-module';
import { exchange } from './exchange';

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

  /** Разговор — до обмена: изменится, пока шёл ответ, — `VERSION_CONFLICT`. */
  protected async load(_: unknown, caller: Caller<U>) {
    const owner = this.subject(caller).uuid;
    return ok({ talk: await this.resolve.talks.findById(owner) });
  }

  /** Порядок записи: «Вопрос», затем «Разговор». */
  protected async execute(
    { text, fresh }: ParsedInputOf<typeof AskUcDef>,
    { talk }: Loaded,
    uow: UnitOfWork,
    caller: Caller<U>,
    trace: Trace,
  ) {
    const keep = this.resolve.limits.history ?? HISTORY;
    const owner = this.subject(caller).uuid;
    const history = fresh ? [] : (talk?.turns.slice(-keep) ?? []);
    const at = this.now();
    const { answer, cost } = await exchange(this.resolve, {
      text,
      history,
      caller,
      trace,
    });
    const outcome = answer === undefined ? 'failed' : 'answered';
    const asked = QuestionAr.create(
      {
        uuid: crypto.randomUUID(),
        askedBy: owner,
        outcome,
        ...(cost === undefined ? {} : { cost }),
      },
      at,
    );
    if (!asked.ok) return asked;
    uow.register(asked.value, this.resolve.questions);
    // `fresh` забывает при любом итоге; неудача хода не добавляет.
    if (fresh) talk?.forget(at);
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
    return ok({ outcome } as const);
  }
}
