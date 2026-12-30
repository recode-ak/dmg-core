import { UiModuleDef } from 'dmg-ui';
import { LendingStoryDef } from './lending/lending.story';
import { LoanListScreenDef } from './lending/loan-list.screen';
// gen:imports

/** UI-модуль `loans`: его экраны, сторис, уведомления, места и вклады. */
export const LoansUiModuleDef = UiModuleDef.define({
  name: 'loans',
  label: 'Выдачи',
  description: 'Кто что взял.',
  screens: [
    LoanListScreenDef,
    // gen:screens
  ],
  stories: [
    LendingStoryDef,
    // gen:stories
  ],
  notifications: [
    // gen:notifications
  ],
  sockets: [
    // gen:sockets
  ],
  plugs: [
    // gen:plugs
  ],
});
