import type { GraphProvider } from '../graph-provider';
import { DocsGenError } from './docs-gen-error';
import type { GraphDocsKind } from './graph-docs.types';

/**
 * Объявления `docs()` поставщиков (D-121), проверенные по их `kinds()`: форма,
 * принадлежность вида, повтор. Общий источник раскладки дерева состояния
 * (`DocsLayout`) и путей к коду узла (`NodeCodeResolver`).
 * @see src/graph/docs/state-docs.test.ts
 */
export class DocsDeclarations {
  private readonly byKind: ReadonlyMap<string, GraphDocsKind>;

  private constructor(private readonly items: readonly GraphDocsKind[]) {
    this.byKind = new Map(items.map((item) => [item.kind, item]));
  }

  // Поставщики — по имени: порядок `providers` приложения на вывод не влияет.
  // Форма объявления сверяется: поставщик другой версии пакета мог прислать
  // иной контракт (утиная проверка вместо `instanceof`).
  static of(providers: readonly GraphProvider[]): DocsDeclarations {
    const sorted = [...providers].sort((a, b) =>
      DocsDeclarations.compareText(a.name, b.name),
    );
    return new DocsDeclarations(
      sorted.flatMap((provider) => DocsDeclarations.ofProvider(provider)),
    );
  }

  /** Объявления в порядке поставщиков по имени, внутри — в порядке `docs()`. */
  list(): readonly GraphDocsKind[] {
    return this.items;
  }

  /** Объявление вида; не объявленный вид — `undefined`. */
  get(kind: string): GraphDocsKind | undefined {
    return this.byKind.get(kind);
  }

  private static ofProvider(provider: GraphProvider): GraphDocsKind[] {
    if (typeof provider.docs !== 'function') return [];
    const own = new Set(provider.kinds().nodes.map((spec) => spec.kind));
    const seen = new Set<string>();
    const where = `docs() поставщика «${provider.name}»`;
    const items: unknown = provider.docs();
    if (!Array.isArray(items)) {
      throw new DocsGenError(`${where}: вернул не массив объявлений`);
    }
    return items.map((item: unknown) => {
      DocsDeclarations.checkShape(item, where);
      if (!own.has(item.kind)) {
        throw new DocsGenError(
          `${where}: вид «${item.kind}» не объявлен в его kinds().nodes`,
        );
      }
      if (seen.has(item.kind)) {
        throw new DocsGenError(`${where}: вид «${item.kind}» объявлен дважды`);
      }
      seen.add(item.kind);
      return item;
    });
  }

  private static checkShape(
    item: unknown,
    where: string,
  ): asserts item is GraphDocsKind {
    if (typeof item !== 'object' || item === null) {
      throw new DocsGenError(`${where}: объявление — не объект`);
    }
    const { kind, layout, section, code, owns } = item as Record<
      string,
      unknown
    >;
    if (typeof kind !== 'string') {
      throw new DocsGenError(`${where}: у объявления нет строки kind`);
    }
    if (layout !== undefined && layout !== 'page' && layout !== 'row') {
      throw new DocsGenError(
        `${where}: у вида «${kind}» layout «${String(layout)}» — нужен 'page' или 'row'`,
      );
    }
    if (section !== undefined && typeof section !== 'function') {
      throw new DocsGenError(`${where}: у вида «${kind}» section — не функция`);
    }
    if (code !== undefined && typeof code !== 'function') {
      throw new DocsGenError(`${where}: у вида «${kind}» code — не функция`);
    }
    if (section !== undefined && layout === 'row') {
      throw new DocsGenError(
        `${where}: у вида «${kind}» section при layout 'row' — раздел есть только у страницы`,
      );
    }
    DocsDeclarations.checkOwns(kind, owns, layout, section, where);
  }

  // `owns` без раздела или у строки молча убрал бы свойство из вывода:
  // вывести его некому.
  private static checkOwns(
    kind: string,
    owns: unknown,
    layout: unknown,
    section: unknown,
    where: string,
  ): void {
    if (owns === undefined) return;
    if (!Array.isArray(owns) || !owns.every((k) => typeof k === 'string')) {
      throw new DocsGenError(
        `${where}: у вида «${kind}» owns — не массив строк`,
      );
    }
    if (layout === 'row') {
      throw new DocsGenError(
        `${where}: у вида «${kind}» owns при layout 'row' — свойства пропускает только страница`,
      );
    }
    if (section === undefined) {
      throw new DocsGenError(
        `${where}: у вида «${kind}» owns без section — пропущенные свойства некому вывести`,
      );
    }
  }

  // По кодовым единицам, не `localeCompare`: порядок не зависит от локали.
  private static compareText(a: string, b: string): number {
    if (a === b) return 0;
    return a < b ? -1 : 1;
  }
}
