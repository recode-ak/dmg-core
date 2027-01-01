import type { WebNode } from './web-graph.types';

/**
 * Виды узлов ядра и `dmg-ui`, у которых есть свой смысл на странице, — единственное
 * место этих имён. `dmg-ui` ядро не импортирует, поэтому его имена записаны здесь.
 * Вид, которого тут нет, показывается словами своего поставщика.
 */
export const NODE = {
  app: 'app',
  module: 'module',
  aggregate: 'aggregate',
  useCase: 'useCase',
  eventReaction: 'eventReaction',
  job: 'job',
  event: 'event',
  error: 'error',
  domainRule: 'domainRule',
  process: 'process',
  stage: 'processStage',
  uiApp: 'uiApp',
  uiSet: 'uiSet',
  uiModule: 'uiModule',
  story: 'story',
  screen: 'screen',
  action: 'action',
  variant: 'variant',
  notification: 'notification',
  notificationAction: 'notificationAction',
  plug: 'plug',
  socket: 'socket',
  chatEntry: 'chatEntry',
  chatEntryPoint: 'chatEntryPoint',
  chatMessenger: 'chatMessenger',
  chatReaction: 'chatReaction',
  chatSignal: 'chatSignal',
} as const;

/** Виды связей — на тех же условиях. */
export const EDGE = {
  agentReads: 'agentReads',
  calls: 'calls',
  checks: 'checks',
  dependsOn: 'dependsOn',
  emits: 'emits',
  failsWith: 'failsWith',
  subscribes: 'subscribes',
  touches: 'touches',
  nests: 'nests',
  performs: 'performs',
  catches: 'catches',
  entry: 'entry',
  hosts: 'hosts',
  includes: 'includes',
  invokes: 'invokes',
  leads: 'leads',
  leadsTo: 'leadsTo',
  links: 'links',
  notifiedBy: 'notifiedBy',
  omits: 'omits',
  plugs: 'plugs',
  reads: 'reads',
  recipients: 'recipients',
  redirects: 'redirects',
  refreshedBy: 'refreshedBy',
  chatEnters: 'chatEnters',
  chatOpens: 'chatOpens',
} as const;

const KNOWN: ReadonlySet<string> = new Set(Object.values(EDGE));

/** Связь чужого поставщика: что она значит, страница не знает. */
export function isForeignEdge(kind: string): boolean {
  return !KNOWN.has(kind);
}

export function isQuery(node: WebNode): boolean {
  return node.kind === NODE.useCase && node.props.type === 'query';
}
export function isCommand(node: WebNode): boolean {
  return node.kind === NODE.useCase && node.props.type !== 'query';
}

/** Виды элементов управления: нажатие, сигнал — то, что вызывает операцию. */
export const CONTROLS: readonly string[] = [
  NODE.action,
  NODE.variant,
  NODE.notificationAction,
  NODE.chatSignal,
];
