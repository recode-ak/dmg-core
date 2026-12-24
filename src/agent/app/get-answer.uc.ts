import { UseCaseFromDef } from '#core/app/use-case/use-case-from-def';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import { ok } from '#core/kernel/result/result';
import type { AgentModuleDef } from '../agent.module';
import type { TalkAr } from '../talk/talk.ar';
import { GetAnswerUcDef } from '../talk/uc/get-answer.uc';
import type { AgentModuleDeps } from './create-agent-module';
import { ownerId } from './owner';

type Loaded = { readonly talk: TalkAr | undefined };

export class GetAnswerUc<U extends Identified> extends UseCaseFromDef<
  typeof GetAnswerUcDef,
  AgentModuleDeps<U>,
  Loaded,
  U
> {
  constructor(deps: AgentModuleDeps<U>, module: typeof AgentModuleDef) {
    super(GetAnswerUcDef, deps, module);
  }

  protected async load(_: unknown, caller: Caller<U>) {
    const owner = ownerId(this.subject(caller).uuid);
    return ok({ talk: await this.resolve.talks.findById(owner) });
  }

  protected async execute(_: unknown, { talk }: Loaded) {
    // Протухший не показывается; сотрут его `ask` или `forgetTalks`.
    const last = talk?.expired(this.now()) ? undefined : talk?.turns.at(-1);
    if (last === undefined) return ok({});
    const { answer, place } = last;
    return ok({
      answer: { text: answer, ...(place === undefined ? {} : { place }) },
    });
  }
}
