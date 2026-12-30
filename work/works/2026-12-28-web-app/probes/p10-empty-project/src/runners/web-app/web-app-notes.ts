import type { AnyUiAppDef } from 'dmg-ui';
import { PageNotes } from 'dmg-ui/web-ui';

export const webAppNotes = (app: AnyUiAppDef): PageNotes =>
  PageNotes.of(app, []);
