import {
  JobFromDef,
  type JobReport,
  type JobRun,
} from '#core/app/job/job-from-def';
import type { UnitOfWork } from '#core/app/uow/unit-of-work';
import type { Identified } from '#core/kernel/caller/caller';
import { ok } from '#core/kernel/result/result';
import type { AgentModuleDef } from '../agent.module';
import { ForgetTalksJobDef } from '../talk/job/forget-talks.job';
import type { TalkAr } from '../talk/talk.ar';
import type { AgentModuleDeps } from './create-agent-module';
import { TALK_TTL_MS } from './limits';

/** Стирает тексты разговоров, молчащих `TALK_TTL_MS`. */
export class ForgetTalksJob<U extends Identified> extends JobFromDef<
  typeof ForgetTalksJobDef,
  AgentModuleDeps<U>
> {
  constructor(deps: AgentModuleDeps<U>, module: typeof AgentModuleDef) {
    super(ForgetTalksJobDef, deps, module);
  }

  protected async run(job: JobRun): Promise<JobReport> {
    const idle = await this.resolve.talks.findIdle(this.now() - TALK_TTL_MS);
    return job.forEach(idle, (talk, uow) => this.forget(talk, uow));
  }

  private async forget(talk: TalkAr, uow: UnitOfWork) {
    const forgotten = talk.forget(this.now());
    if (!forgotten.ok) return forgotten;
    uow.register(talk, this.resolve.talks);
    return ok();
  }
}
