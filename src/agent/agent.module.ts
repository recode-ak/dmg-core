import { ModuleDef } from '#core/domain/contracts/module-def';
import { QuestionArDef } from './question/question.ar';
import { ForgetTalksJobDef } from './talk/job/forget-talks.job';
import { TalkArDef } from './talk/talk.ar';
import { AskUcDef } from './talk/uc/ask.uc';
import { EndTalkUcDef } from './talk/uc/end-talk.uc';
import { GetAnswerUcDef } from './talk/uc/get-answer.uc';

/**
 * Паспорт модуля `agent`: продукт добавляет его в `modules` приложения, файлов
 * модуля у себя не заводит (`suppliedBy`). Что открыто агенту — `AgentManifest`.
 */
export const AgentModuleDef = ModuleDef.define({
  name: 'agent',
  label: 'Агент',
  description:
    'Человек спрашивает приложение своими словами: агент читает то, что ему открыто, и отвечает.',
  suppliedBy: 'dmg-core',
  dependsOn: [],
  aggregates: [TalkArDef, QuestionArDef],
  useCases: [AskUcDef, GetAnswerUcDef, EndTalkUcDef],
  reactions: [],
  jobs: [ForgetTalksJobDef],
});
