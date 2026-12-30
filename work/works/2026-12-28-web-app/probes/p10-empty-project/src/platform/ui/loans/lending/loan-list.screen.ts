import { ScreenDef } from 'dmg-ui';
import * as v from 'valibot';

/** Экран `loanList` модуля `loans`. */
export const LoanListScreenDef = ScreenDef.define({
  name: 'loanList',
  label: 'На руках',
  description: 'Читатель видит, кто что взял.',
  reads: [],
  data: v.object({
    loans: v.array(
      v.object({ uuid: v.string(), title: v.string(), borrower: v.string() }),
    ),
  }),
  exits: {
    done: {
      label: 'Список закрыт',
      description: 'Читатель закончил смотреть список.',
    },
  },
});
