import { CodeLoader, CodeLoaders } from 'dmg-ui';
import { LoanListScreenDef, LoansUiModuleDef } from '../../../platform/ui';
import { LoanListScreenCode } from './lending/loan-list.scode';
// gen:imports

/** Реестр кода модуля `loans`. */
export const loansCodes = (): CodeLoaders =>
  CodeLoaders.of(LoansUiModuleDef, [
    CodeLoader.screen(LoanListScreenDef, async () => new LoanListScreenCode()),
    // gen:codes
  ]);
