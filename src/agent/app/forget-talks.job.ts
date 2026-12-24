import { JobFromDef, type JobReport } from '#core/app/job/job-from-def';
import type { Identified } from '#core/kernel/caller/caller';
import type { AgentModuleDef } from '../agent.module';
import { ForgetTalksJobDef } from '../talk/job/forget-talks.job';
import type { AgentModuleDeps } from './create-agent-module';

/** Пока пустой прогон: срок разговоров ещё не считается. */
export class ForgetTalksJob<U extends Identified> extends JobFromDef<
  typeof ForgetTalksJobDef,
  AgentModuleDeps<U>
> {
  constructor(deps: AgentModuleDeps<U>, module: typeof AgentModuleDef) {
    super(ForgetTalksJobDef, deps, module);
  }

  protected async run(): Promise<JobReport> {
    return { processed: 0, failed: 0 };
  }
}
