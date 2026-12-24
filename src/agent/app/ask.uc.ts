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
import { Limits } from './limits';
import { ownerId } from './owner';

type Loaded = {
  readonly talk: TalkAr | undefined;
  /** Записанные вопросы, нужные для счёта пределов. */
  readonly asked: readonly QuestionAr[];
};

/** Ходов разговора, которые помнит агент, если продукт не задал. */
const HISTORY = 10;

export class AskUc<U extends Identified> extends UseCaseFromDef<
  typeof AskUcDef,
  AgentModuleDeps<U>,
  Loaded,
  U
> {
  /** Один на приложение: в нём вопросы, на которые ещё отвечают. */
  private readonly limits: Limits;

  constructor(deps: AgentModuleDeps<U>, module: typeof AgentModuleDef) {
    super(AskUcDef, deps, module);
    this.limits = new Limits(deps.limits);
  }

  /**
   * Разговор и «Вопросы» — до обмена: изменится разговор, пока шёл ответ, —
   * `VERSION_CONFLICT`; не читаются «Вопросы» — модель не зовётся.
   */
  protected async load(_: unknown, caller: Caller<U>) {
    const owner = ownerId(this.subject(caller).uuid);
    const since = this.limits.since(this.now());
    return ok({
      talk: await this.resolve.talks.findById(owner),
      asked: await this.resolve.questions.findSince(since),
    });
  }

  /** Порядок записи: «Вопрос», затем «Разговор». */
  protected async execute(
    { text, fresh }: ParsedInputOf<typeof AskUcDef>,
    { talk, asked: stored }: Loaded,
    uow: UnitOfWork,
    caller: Caller<U>,
    trace: Trace,
  ) {
    const keep = this.resolve.limits.history ?? HISTORY;
    const owner = ownerId(this.subject(caller).uuid);
    const at = this.now();
    // Забывается до проверки пределов и пишется при любом итоге.
    const forgotten = fresh || talk?.expired(at) === true;
    if (forgotten) talk?.forget(at);
    const history = talk?.turns.slice(-keep) ?? [];
    const refused = this.limits.refusal(stored, owner, at);
    if (refused !== undefined) {
      if (talk) uow.register(talk, this.resolve.talks);
      return ok(refused);
    }
    // Без `await` после `refusal`: следующий вопрос уже видит этот.
    const uuid = crypto.randomUUID();
    this.limits.note({ uuid, askedBy: owner, createdAt: at });
    const { answer, cost } = await exchange(this.resolve, {
      text,
      history,
      forgotten: !fresh && history.length === 0,
      caller,
      trace,
    }).catch((error: unknown) => {
      // Без итога вопрос держал бы предел суток и месяца.
      this.limits.note({
        uuid,
        askedBy: owner,
        createdAt: at,
        outcome: 'failed',
      });
      throw error;
    });
    const outcome = answer === undefined ? 'failed' : 'answered';
    this.limits.note({ uuid, askedBy: owner, createdAt: at, outcome });
    const asked = QuestionAr.create(
      {
        uuid,
        askedBy: owner,
        outcome,
        ...(cost === undefined ? {} : { cost }),
      },
      at,
    );
    if (!asked.ok) return asked;
    uow.register(asked.value, this.resolve.questions);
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
    if (outcome === 'failed') {
      // Третья неудача подряд сама объявляет перерыв.
      const until = this.limits.pause(stored, owner, at, this.now());
      if (until !== undefined) return ok({ outcome: 'paused', until } as const);
    }
    return ok({ outcome } as const);
  }
}
