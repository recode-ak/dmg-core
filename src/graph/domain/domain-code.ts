import type { GraphDocsCode } from '../docs/graph-docs.types';
import type { GraphNode } from '../graph.types';
import { GraphId } from '../graph-id';
import type { DomainSlot } from './domain-code.types';

/**
 * Пути к коду узлов домена по раскладке MAN-10: Def — в каталоге модуля
 * домена, реализация — по тому же пути в каталоге реализации. Модуль —
 * сегмент 1 `id`, имя — последний сегмент. Кода внешнего модуля и модуля из
 * пакета в проекте нет: ни они, ни их потомки не ищутся.
 * @see src/graph/docs/state-docs.code.test.ts
 */
export class DomainCode {
  // Порядок слотов — порядок путей на странице: Def раньше реализации.
  private static readonly SLOTS: ReadonlyMap<string, readonly DomainSlot[]> =
    new Map([
      ['module', DomainCode.pair('module')],
      ['aggregate', [{ place: 'domain', suffix: 'ar' }]],
      ['useCase', DomainCode.pair('uc')],
      ['eventReaction', DomainCode.pair('er')],
      ['job', DomainCode.pair('job')],
    ]);

  private static pair(suffix: string): readonly DomainSlot[] {
    return [
      { place: 'domain', suffix },
      { place: 'backend', suffix },
    ];
  }

  /** `externals` — `id` модулей, чьего кода в проекте нет: внешних и из пакета. */
  constructor(private readonly externals: ReadonlySet<string>) {}

  of(node: GraphNode, lookup: GraphDocsCode): readonly string[] | undefined {
    const id = GraphId.parse(node.id);
    if (this.externals.has(id.prefix(2).toString())) return undefined;
    const { segments } = id;
    const module = segments[1] ?? '';
    const name = segments.at(-1) ?? '';
    return (DomainCode.SLOTS.get(node.kind) ?? []).flatMap(
      ({ place, suffix }) => lookup.find({ place, module, name, suffix }),
    );
  }
}
