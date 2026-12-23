import { isCommand, isQuery } from './kinds';
import { uniqueBy } from './unique-by';
import type { WebGraph } from './web-graph';
import type { WebNode } from './web-graph.types';

export interface Gap {
  readonly key: string;
  readonly title: string;
  readonly note: string;
  readonly nodes: readonly WebNode[];
}

export function gaps(g: WebGraph): Gap[] {
  const hasUi = g.ofKind('screen').length > 0;
  const invoked = (op: WebNode): boolean =>
    g.in(op.id, 'invokes').length + g.in(op.id, 'calls').length > 0;
  const all: Gap[] = [
    {
      key: 'silent',
      title: 'Случается, но никто не откликается',
      note: 'На событие нет ни реакции, ни сообщения. Возможно, оно нужно только для истории.',
      nodes: g
        .ofKind('event')
        .filter(
          (e) =>
            g.in(e.id, 'subscribes').length +
              g.in(e.id, 'notifiedBy').length +
              g.in(e.id, 'refreshedBy').length ===
            0,
        ),
    },
    {
      key: 'unreachable',
      title: 'Операция есть, а кнопки нет',
      note: 'Ни экран, ни сообщение, ни другая операция её не вызывают. Вызов может стоять в коде мимо графа.',
      nodes: hasUi
        ? g.ofKind('useCase').filter((op) => isCommand(op) && !invoked(op))
        : [],
    },
    {
      key: 'unread',
      title: 'Чтение, которым никто не пользуется',
      note: 'Запрос не читают ни экраны, ни сообщения, ни операции — по данным графа.',
      nodes: hasUi
        ? g
            .ofKind('useCase')
            .filter(
              (op) =>
                isQuery(op) &&
                !invoked(op) &&
                g.in(op.id, 'reads').length +
                  g.in(op.id, 'recipients').length ===
                  0,
            )
        : [],
    },
    {
      key: 'omitted',
      title: 'Сценарий есть, но не включён',
      note: 'Приложение прямо говорит, что не включает его; переходы в него отрезаны.',
      nodes: uniqueBy(
        g.doc.edges
          .filter((e) => e.kind === 'omits')
          .flatMap((e) => g.node(e.to) ?? []),
        (n) => n.id,
      ),
    },
    {
      key: 'untouched',
      title: 'Данные, которые никто не меняет',
      note: 'Ни одна операция графа ими не управляет: заводятся снаружи или меняются попутно с соседними.',
      nodes: g
        .ofKind('aggregate')
        .filter((a) => g.sources(a.id, 'touches').every(isQuery)),
    },
  ];
  return all.filter((gap) => gap.nodes.length > 0);
}
