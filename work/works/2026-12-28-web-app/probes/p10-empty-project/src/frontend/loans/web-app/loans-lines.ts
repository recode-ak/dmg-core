import { ModuleViews } from 'dmg-ui/web-ui';
import { LoanListScreenDef, LoansUiModuleDef } from '../../../platform/ui';
import { screenShow } from '../../web-app-kit/screen-views';

export const loansViews = ModuleViews.of(LoansUiModuleDef, [
  screenShow(LoanListScreenDef, (data) => ({
    items: {
      list: 'loans',
      rows: data.loans.map(({ title, borrower }) => ({
        title,
        detail: borrower,
      })),
      none: 'Всё на полках',
    },
  })),
]);
