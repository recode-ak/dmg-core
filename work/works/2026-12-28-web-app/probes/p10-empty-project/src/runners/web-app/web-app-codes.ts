import { AppCodeLoaders } from 'dmg-ui';
import { booksCodes } from '../../frontend/books/logic';
import { loansCodes } from '../../frontend/loans/logic';
import { LibraryWebUiAppDef } from './library-web.ui-app';

export const libraryWebCodes = (): AppCodeLoaders =>
  AppCodeLoaders.of(LibraryWebUiAppDef, [booksCodes(), loansCodes()]);
