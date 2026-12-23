import type { WebNode } from './web-graph.types';

export function isQuery(node: WebNode): boolean {
  return node.kind === 'useCase' && node.props.type === 'query';
}
export function isCommand(node: WebNode): boolean {
  return node.kind === 'useCase' && node.props.type !== 'query';
}

/** Виды элементов управления: нажатие, сигнал — то, что вызывает операцию. */
export const CONTROLS = [
  'action',
  'variant',
  'notificationAction',
  'chatSignal',
];
