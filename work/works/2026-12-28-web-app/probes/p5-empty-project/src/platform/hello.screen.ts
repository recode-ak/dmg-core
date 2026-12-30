import { ScreenDef } from 'dmg-ui';
import * as v from 'valibot';

export const HelloScreenDef = ScreenDef.define({
  name: 'hello',
  label: 'Привет',
  description: 'Приветствие.',
  params: v.strictObject({}),
  reads: [],
  data: v.object({ greeting: v.pipe(v.string(), v.description('Приветствие')) }),
  actions: {
    close: { label: 'Закрыть', description: 'Закончить.' },
  },
  exits: {
    closed: { label: 'Закрыто', description: 'Человек закрыл.' },
  },
  examples: {
    show: {
      label: 'Приветствие',
      description: 'Одна строка.',
      params: {},
      data: { greeting: 'Здравствуй' },
    },
  },
});
