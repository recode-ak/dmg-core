import { ModuleViews } from 'dmg-ui/web-ui';
import { screenShow } from '../kit/web-app-kit/screen-views';
import { HelloUiModuleDef } from '../platform/app';
import { HelloScreenDef } from '../platform/hello.screen';

export const helloViews = ModuleViews.of(HelloUiModuleDef, [
  screenShow(HelloScreenDef, (data) => ({ title: data.greeting })),
]);
