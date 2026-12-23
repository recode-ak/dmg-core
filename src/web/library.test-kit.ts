import { WebGraph } from './graph/web-graph';
import type { NodeProps, WebEdge, WebNode } from './graph/web-graph.types';

function node(
  id: string,
  kind: string,
  label: string,
  props: NodeProps = {},
  description = '',
): WebNode {
  const parent = id.split('/').slice(0, -1).join('/');
  return { id, kind, label, description, props, ...(parent ? { parent } : {}) };
}
function edge(from: string, kind: string, to: string): WebEdge {
  return { from, kind, to };
}

/** Маленькая библиотека: выдача книги, реакция, задание, сообщения, общий экран и дело. */
export const library = (): WebGraph =>
  new WebGraph({
    app: { name: 'lib', version: '1' },
    providers: [
      {
        name: 'dmg',
        nodeKinds: [{ kind: 'gizmo', label: 'Штука', description: '' }],
        edgeKinds: [],
      },
    ],
    nodes: [
      node('lib', 'app', 'Библиотека'),
      node('lib/loan', 'module', 'Выдача'),
      node('lib/loan/loan', 'aggregate', 'Выдача книги', {
        statuses: {
          open: { label: 'На руках' },
          late: { label: 'Просрочена' },
          closed: { label: 'Возвращена' },
        },
        transitions: {
          expire: { from: ['open'], to: 'late' },
          close: { from: ['open', 'late'], to: 'closed' },
          lose: { from: ['late'], to: 'closed' },
        },
      }),
      node('lib/loan/loan/returned', 'event', 'Книга возвращена'),
      node('lib/loan/loan/ignored', 'event', 'Никому не нужно'),
      node('lib/loan/giveBack', 'useCase', 'Вернуть книгу', {
        type: 'command',
        callers: ['user'],
      }),
      node('lib/loan/hidden', 'useCase', 'Списать книгу', {
        type: 'command',
        callers: ['user'],
      }),
      node('lib/loan/list', 'useCase', 'Мои книги', {
        type: 'query',
        callers: ['user'],
      }),
      node('lib/loan/watch', 'job', 'Проверить сроки', {
        schedule: { kind: 'interval', intervalMs: 3_600_000 },
      }),
      node('lib/stock', 'module', 'Полки'),
      node('lib/stock/shelf', 'aggregate', 'Полка'),
      node('lib/stock/putBack', 'eventReaction', 'Поставить на полку'),
      node('lib/stock/move', 'useCase', 'Переставить', {
        type: 'command',
        callers: ['system'],
      }),
      node('lib/way', 'process', 'Путь читателя', {
        stages: ['take', 'read', 'back'],
        outcomes: [{ name: 'done', label: 'Вернул' }],
      }),
      node('lib/way/back', 'processStage', 'Возвращает', {
        next: [
          { when: 'вернул', outcome: 'done' },
          { when: 'берёт ещё', to: 'take' },
        ],
        nested: [],
      }),
      node('lib/way/read', 'processStage', 'Читает', {
        next: [{ when: 'дочитал', to: 'back' }],
        nested: [{ process: 'talk', outcomes: [{ name: 'said', to: 'back' }] }],
      }),
      node('lib/way/take', 'processStage', 'Берёт книгу', {
        next: [{ when: 'взял', to: 'read' }],
        nested: [],
      }),
      node('lib/talk', 'process', 'Отзыв', {
        stages: [],
        outcomes: [{ name: 'said', label: 'Сказал' }],
      }),
      node('ui', 'uiModule', 'Мои книги'),
      node('ui/shared', 'screen', 'Книга'),
      node('ui/shared/back', 'action', 'Вернуть'),
      node('ui/shared/more', 'action', 'Подробнее'),
      node('ui/first', 'story', 'Вернуть книгу'),
      node('ui/second', 'story', 'Посмотреть книгу'),
      node('ui/tasks', 'screen', 'Дела'),
      node('ui/place', 'socket', 'Место дел'),
      node('ui/due', 'plug', 'Пора вернуть'),
      node('ui/due/back', 'variant', 'Вернуть сейчас'),
      node('ui/third', 'story', 'Мои дела'),
      node(
        'ui/thanks',
        'notification',
        'Спасибо',
        {},
        'Читателю сообщают, что книга принята.',
      ),
      node(
        'ui/desk',
        'notification',
        'Книга вернулась',
        {},
        'Хранителю и читателю сообщают, что книга на месте.',
      ),
      node(
        'ui/digest',
        'notification',
        'Сводка',
        {},
        'Утренняя сводка хранителю: сколько книг ждёт.',
      ),
      node(
        'ui/keeper',
        'notification',
        'Полка полна',
        {},
        'Хранителю напоминают о полке.',
      ),
      node(
        'ui/board',
        'notification',
        'Доска',
        { recipients: { from: 'place' } },
        'Объявление на доске.',
      ),
    ],
    edges: [
      edge('lib/loan/giveBack', 'touches', 'lib/loan/loan'),
      edge('lib/loan/giveBack', 'emits', 'lib/loan/loan/returned'),
      edge('lib/loan/hidden', 'touches', 'lib/loan/loan'),
      edge('lib/loan/hidden', 'emits', 'lib/loan/loan/ignored'),
      edge('lib/loan/list', 'touches', 'lib/loan/loan'),
      edge('lib/loan/watch', 'touches', 'lib/loan/loan'),
      edge('lib/stock/putBack', 'subscribes', 'lib/loan/loan/returned'),
      edge('lib/stock/putBack', 'calls', 'lib/stock/move'),
      edge('lib/stock/putBack', 'calls', 'lib/loan/list'),
      edge('lib/stock/move', 'touches', 'lib/stock/shelf'),
      edge('lib/loan', 'dependsOn', 'lib/stock'),
      edge('lib/way/read', 'nests', 'lib/talk'),
      edge('lib/way/back', 'performs', 'lib/loan/giveBack'),
      edge('ui/shared/back', 'invokes', 'lib/loan/giveBack'),
      edge('ui/due/back', 'invokes', 'lib/loan/giveBack'),
      edge('ui/due', 'plugs', 'ui/place'),
      edge('ui/tasks', 'hosts', 'ui/place'),
      edge('ui/first', 'includes', 'ui/shared'),
      edge('ui/second', 'includes', 'ui/shared'),
      edge('ui/third', 'includes', 'ui/tasks'),
      edge('ui/shared', 'reads', 'lib/loan/list'),
      edge('ui/thanks', 'notifiedBy', 'lib/loan/loan/returned'),
      edge('lib/loan/giveBack', 'failsWith', 'dmg-core/NOT_FOUND'),
    ],
  });
