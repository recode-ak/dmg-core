import { AppCodeLoaders, CodeLoader, CodeLoaders } from 'dmg-ui';
import { HelloUiModuleDef, TrialUiAppDef } from '../platform/app';
import { HelloScreenDef } from '../platform/hello.screen';
import { HelloScreenCode } from './hello.scode';

export const trialCodes = (): AppCodeLoaders =>
  AppCodeLoaders.of(TrialUiAppDef, [
    CodeLoaders.of(HelloUiModuleDef, [
      CodeLoader.screen(HelloScreenDef, async () => new HelloScreenCode()),
    ]),
  ]);
