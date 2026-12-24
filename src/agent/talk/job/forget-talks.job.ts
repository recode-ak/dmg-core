import { JobDef } from '#core/domain/contracts/job-def';
import { TalkArDef } from '../talk.ar';

export const ForgetTalksJobDef = JobDef.define({
  name: 'forgetTalks',
  label: 'Забыть старые разговоры',
  description: 'Раз в час стирает тексты разговоров, срок которых вышел.',
  schedule: { kind: 'interval', intervalMs: 3_600_000 },
  scans: [TalkArDef],
});
