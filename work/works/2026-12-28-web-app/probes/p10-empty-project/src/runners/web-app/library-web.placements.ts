import type { PagePlacement } from 'dmg-ui/web-ui';
import { BookCardScreenDef } from '../../platform/ui';

export const libraryWebPlacements: readonly PagePlacement[] = [
  { screen: BookCardScreenDef, region: 'side' },
];
