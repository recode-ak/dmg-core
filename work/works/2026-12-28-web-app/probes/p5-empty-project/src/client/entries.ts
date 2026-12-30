import {
  type ModuleEntry,
  ModulePages,
  type ModulePassport,
  type PageClient,
  type PageDrafts,
} from 'dmg-ui/web-ui';
import { TrialUiSetDef, HelloUiModuleDef } from '../platform/app';

export const trialEntries = (
  client: PageClient,
  passports: readonly ModulePassport[],
  faults: (module: string) => void,
  drafts: PageDrafts,
): readonly ModuleEntry<HTMLElement>[] =>
  passports.map((passport) => {
    const pages = new ModulePages(client, HelloUiModuleDef, {
      set: TrialUiSetDef,
      faults: () => faults(passport.name),
      drafts,
    });
    return {
      passport,
      load: async () => (await import('../web')).helloModule(pages),
    };
  });
