import { AppDef } from 'dmg-core';
import { UiAppDef, UiModuleDef, UiSetDef } from 'dmg-ui';
import { PAGE_CHANNEL, PageRouteDef } from 'dmg-ui/web-ui';
import { HelloScreenDef } from './hello.screen';

export const HelloUiModuleDef = UiModuleDef.define({
  name: 'hello',
  label: 'Привет',
  description: 'Модуль приветствия.',
  screens: [HelloScreenDef],
  stories: [],
});

export const TrialUiSetDef = UiSetDef.define({
  name: 'trial',
  label: 'UI пробы',
  description: 'Набор UI-модулей.',
  app: AppDef.define({
    name: 'trial',
    label: 'Проба',
    description: 'Пробное приложение.',
    modules: [],
  }),
  modules: [HelloUiModuleDef],
});

export const TrialUiAppDef = UiAppDef.define({
  name: 'trial',
  label: 'Проба',
  description: 'Пробное web-приложение.',
  set: TrialUiSetDef,
  channel: PAGE_CHANNEL,
  stories: [],
  notifications: [],
  entries: {
    start: {
      label: 'Привет',
      description: 'Приветствие.',
      address: HelloScreenDef.at({}),
    },
  },
});

export const trialRoutes: readonly PageRouteDef[] = [
  PageRouteDef.define({
    name: 'hello',
    label: 'Привет',
    description: 'Приветствие.',
    visible: true,
    path: '/',
    entry: 'start',
  }),
];
