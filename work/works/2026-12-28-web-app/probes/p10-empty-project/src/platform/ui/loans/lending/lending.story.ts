import { StoryDef } from 'dmg-ui';
import { LoanListScreenDef } from './loan-list.screen';
// gen:imports

/** Сторис `lending` модуля `loans`. */
export const LendingStoryDef = StoryDef.define({
  name: 'lending',
  label: 'Выдачи',
  description: 'Читатель смотрит список.',
  callers: ['user', 'guest'],
  goal: 'чтобы найти нужное',
  start: LoanListScreenDef,
  screens: [
    LoanListScreenDef,
    // gen:screens
  ],
  outcomes: {
    done: {
      label: 'Список закрыт',
      description: 'Читатель закончил смотреть.',
      exits: [LoanListScreenDef.exits.done],
    },
  },
});
