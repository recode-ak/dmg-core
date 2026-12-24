import type { UnitOfWork } from '#core/app/uow/unit-of-work';
import { UseCaseFromDef } from '#core/app/use-case/use-case-from-def';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import { ok } from '#core/kernel/result/result';
import type { AgentModuleDef } from '../agent.module';
import { TalkAr } from '../talk/talk.ar';
import { EndTalkUcDef } from '../talk/uc/end-talk.uc';
import type { AgentModuleDeps } from './create-agent-module';
import { ownerId } from './owner';

type Loaded = { readonly talk: TalkAr | undefined };

export class EndTalkUc<U extends Identified> extends UseCaseFromDef<
  typeof EndTalkUcDef,
  AgentModuleDeps<U>,
  Loaded,
  U
> {
  constructor(deps: AgentModuleDeps<U>, module: typeof AgentModuleDef) {
    super(EndTalkUcDef, deps, module);
  }

  protected async load(_: unknown, caller: Caller<U>) {
    const owner = ownerId(this.subject(caller).uuid);
    return ok({ talk: await this.resolve.talks.findById(owner) });
  }

  /**
   * Разговора нет — создаётся пустой: первый в жизни вопрос, ответ на который
   * ещё идёт, получит `VERSION_CONFLICT`.
   */
  protected async execute(
    _: unknown,
    { talk }: Loaded,
    uow: UnitOfWork,
    caller: Caller<U>,
  ) {
    const at = this.now();
    let ended = talk;
    if (ended === undefined) {
      const owner = ownerId(this.subject(caller).uuid);
      const created = TalkAr.create({ ownerId: owner }, at);
      if (!created.ok) return created;
      ended = created.value;
    } else {
      ended.forget(at);
    }
    uow.register(ended, this.resolve.talks);
    return ok({});
  }
}
