import { ok } from 'dmg-core';
import { ScreenCode } from 'dmg-ui';
import type { LoanListScreenDef } from '../../../../platform/ui';

/** Код `loanList`: загрузка — заглушка до реализации. */
export class LoanListScreenCode extends ScreenCode<typeof LoanListScreenDef> {
  override async load() {
    return ok({
      loans: [
        {
          uuid: '22222222-2222-4222-8222-222222222222',
          title: 'Идиот',
          borrower: 'Арман',
        },
      ],
    });
  }
}
