// Синтетический поставщик для тестов запросов к графу (D-123): нейтральные виды
// с пометками `impact` и `partOfParent`, острова под отдельные сценарии и
// учебное приложение «экран» — помощники общие для всех тестов запросов.
import { ScreenGraph } from '../../testing/example/screen/screen.graph';
import { AppGraph } from '../domain/app-graph';
import type { Graph } from '../graph';
import type { GraphEdgeInput, GraphNode, GraphNodeInput } from '../graph.types';
import { GraphBuilder } from '../graph-builder';
import type { GraphContribution, GraphProvider } from '../graph-provider';
import type { GraphKinds } from '../kind-registry.types';

export const QUERY_PROVIDER = 'query-toy';

// Значение `impact` вне перечисления — поставщик новее ядра: приведением типа.
const FUTURE_IMPACT = 'future' as never;

const QUERY_KINDS: GraphKinds = {
  nodes: [
    {
      kind: 'area',
      label: 'Область',
      description: 'Группа узлов; явно не часть хозяина.',
      partOfParent: false,
    },
    {
      kind: 'unit',
      label: 'Единица',
      description: 'Обычный узел без пометок.',
    },
    {
      kind: 'panel',
      label: 'Панель',
      description: 'Часть хозяина: изменение панели затрагивает хозяина.',
      partOfParent: true,
    },
    {
      kind: 'widget',
      label: 'Виджет',
      description: 'Часть панели.',
      partOfParent: true,
    },
  ],
  edges: [
    {
      kind: 'ask',
      label: 'Обращается',
      description: 'Начало обращается к концу.',
      impact: 'calls',
    },
    {
      kind: 'ping',
      label: 'Пингует',
      description: 'Второй вид обращения: свой код группы.',
      impact: 'calls',
    },
    {
      kind: 'need',
      label: 'Зависит',
      description: 'Начало зависит от конца.',
      impact: 'depends',
    },
    {
      kind: 'fire',
      label: 'Запускает',
      description: 'Начало запускает конец.',
      impact: 'launches',
    },
    {
      kind: 'hear',
      label: 'Слушает',
      description: 'Конец запускает начало.',
      impact: 'launchedBy',
    },
    { kind: 'nav', label: 'Ведёт к', description: 'Навигация, без пометки.' },
    {
      kind: 'odd',
      label: 'Странная',
      description: 'Значение пометки новее ядра.',
      impact: FUTURE_IMPACT,
    },
  ],
};

const node = (kind: string, id: string): GraphNodeInput => ({
  kind,
  id,
  label: `Узел ${id}`,
  description: `Описание ${id}.`,
});

const edge = (kind: string, from: string, to: string): GraphEdgeInput => ({
  kind,
  from,
  to,
});

/** Тринадцать узлов с общим хвостом `next`: `hub/n01/next` … `hub/n13/next`. */
export const HUB_SIZE = 13;

const hubNodes = (): GraphNodeInput[] =>
  Array.from({ length: HUB_SIZE }, (_, index) => {
    const name = `n${String(index + 1).padStart(2, '0')}`;
    return [node('area', `hub/${name}`), node('unit', `hub/${name}/next`)];
  }).flat();

/**
 * Узлы по островам. Остров A — цель `core/svc` (все значения пометки, цепочки,
 * две ветки одного слоя); B — `core/gate` и подъём к хозяину; C — запуск и
 * подписка; кольца; хвосты и ближайшие для разрешения `id`.
 */
const nodes = (): GraphNodeInput[] => [
  node('area', 'core'),
  ...[
    'svc',
    'caller',
    'pinger',
    'dep',
    'weird',
    'guide',
    'outer',
    'deep',
    'twin',
    'evtc',
    'gate',
    'peer',
    'pub',
    'evt1',
    'evt2',
    'sub',
    'user',
    'both',
  ].map((name) => node('unit', `core/${name}`)),
  node('area', 'core/box'),
  node('panel', 'core/box/tab'),
  node('panel', 'loner'),
  node('area', 'shell'),
  node('panel', 'shell/page'),
  node('widget', 'shell/page/btn'),
  node('unit', 'boss'),
  node('area', 'ring'),
  ...['red', 'green', 'blue'].map((name) => node('unit', `ring/${name}`)),
  node('area', 'wave'),
  ...['up', 'down'].map((name) => node('unit', `wave/${name}`)),
  node('area', 'island'),
  node('area', 'hub'),
  ...hubNodes(),
  node('area', 'stream'),
  node('unit', 'stream/stream'),
  node('area', 'misc'),
  node('area', 'misc/solo'),
  node('unit', 'misc/solo/leaf'),
  node('area', 'misc/left'),
  node('unit', 'misc/left/part'),
  node('area', 'misc/right'),
  node('unit', 'misc/right/part'),
  node('area', 'names'),
  ...['alphz', 'alph-long', 'aloh'].map((name) =>
    node('unit', `names/${name}`),
  ),
];

const edges = (): GraphEdgeInput[] => [
  // Остров A: цель `core/svc`.
  edge('ask', 'core/caller', 'core/svc'),
  edge('ask', 'core/box', 'core/svc'),
  edge('ping', 'core/pinger', 'core/svc'),
  edge('need', 'core/dep', 'core/svc'),
  edge('need', 'loner', 'core/svc'),
  edge('odd', 'core/weird', 'core/svc'),
  edge('nav', 'core/guide', 'core/svc'),
  edge('need', 'core/outer', 'core/dep'),
  edge('need', 'core/deep', 'core/caller'),
  edge('need', 'core/deep', 'core/outer'),
  edge('need', 'core/twin', 'core/caller'),
  edge('ask', 'core/twin', 'core/caller'),
  edge('need', 'core/twin', 'core/dep'),
  edge('fire', 'core/caller', 'core/evtc'),
  edge('ask', 'core/svc', 'vendor/outside'),
  // Хозяин зависит от своей части: к нему ведут и ребро, и подъём.
  edge('need', 'core/box', 'core/box/tab'),
  // Остров B: `core/gate`, часть и хозяин.
  edge('ask', 'shell/page/btn', 'core/gate'),
  edge('ask', 'shell/page', 'core/peer'),
  edge('nav', 'shell/page', 'core/gate'),
  edge('nav', 'core/guide', 'shell/page'),
  edge('need', 'boss', 'shell'),
  // Своё ребро хозяина с тем же видом и концом, что у его части.
  edge('ask', 'shell', 'core/peer'),
  // Остров C: запуск, подписка, дедуп.
  edge('fire', 'core/pub', 'core/evt1'),
  edge('hear', 'core/sub', 'core/evt1'),
  edge('fire', 'core/sub', 'core/evt2'),
  edge('ask', 'core/user', 'core/sub'),
  edge('ping', 'core/user', 'core/sub'),
  edge('need', 'core/both', 'core/evt1'),
  edge('hear', 'core/both', 'core/evt1'),
  // Кольцо зависимостей и кольцо запуска.
  edge('need', 'ring/red', 'ring/green'),
  edge('need', 'ring/green', 'ring/blue'),
  edge('need', 'ring/blue', 'ring/red'),
  edge('fire', 'wave/up', 'wave/down'),
  edge('hear', 'wave/up', 'wave/down'),
];

export class QueryProvider implements GraphProvider {
  readonly name = QUERY_PROVIDER;
  readonly version = '1.0.0';

  kinds(): GraphKinds {
    return QUERY_KINDS;
  }

  contribute(): GraphContribution {
    return { nodes: nodes(), edges: edges() };
  }
}

export const queryGraph = (): Graph =>
  new GraphBuilder().add(new QueryProvider()).build();

/** Граф учебного приложения с поставщиком «экран» (35 узлов, 47 рёбер). */
export const exampleGraph = (): Graph => new AppGraph(ScreenGraph).build();

/** Поставщики того же приложения — для `NodeCodeResolver.of`. */
export const exampleProviders = (): readonly GraphProvider[] =>
  new AppGraph(ScreenGraph).providers();

/** Узел графа; нет узла — ошибка теста, а не `undefined`. */
export function nodeOf(graph: Graph, id: string): GraphNode {
  const found = graph.node(id);
  if (found === undefined) throw new Error(`В графе нет узла «${id}»`);
  return found;
}
