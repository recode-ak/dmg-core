import { PageRouteDef } from 'dmg-ui/web-ui';

export const libraryWebRoutes: readonly PageRouteDef[] = [
  PageRouteDef.define({
    name: 'books',
    label: 'Книги',
    description: 'Список книг.',
    visible: true,
    path: '/',
    entry: 'start',
  }),
  PageRouteDef.define({
    name: 'loans',
    label: 'На руках',
    description: 'Кто что взял.',
    visible: true,
    path: '/loans',
    entry: 'loans',
  }),
];
