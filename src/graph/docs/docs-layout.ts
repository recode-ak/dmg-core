import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';
import { GraphId } from '../graph-id';
import type { GraphProvider } from '../graph-provider';
import type { DocsCatalog } from './docs-catalog';
import { DocsGenError } from './docs-gen-error';
import type { GraphDocsKind, GraphDocsLayout } from './graph-docs.types';

/** Где живёт узел: файл и якорь строки; у страницы якоря нет. */
type DocsHome = { readonly path: string; readonly fragment?: string };

/**
 * Раскладка дерева состояния (D-121): объявления `docs()` поставщиков,
 * проверенные по их `kinds()`, и пути, зеркалящие `id`. Корень — секция
 * `index.md`; узел глубины 2 страничного вида — `<id>/index.md`, глубже —
 * `<id>.md`; строчный — строка на странице ближайшего предка со страницей;
 * вид каталога — строка своего каталога. Коллизия путей — `DocsGenError`.
 * @see src/graph/docs/state-docs.test.ts
 */
export class DocsLayout {
  /** Страница L0: карта корней. */
  static readonly INDEX = 'index.md';

  private readonly declared: ReadonlyMap<string, GraphDocsKind>;
  private readonly rank: ReadonlyMap<string, number>;
  private readonly catalogs: ReadonlyMap<string, DocsCatalog>;
  private readonly paths: ReadonlyMap<string, string>;
  private readonly hosts: ReadonlyMap<string, GraphNode>;

  constructor(
    private readonly graph: Graph,
    providers: readonly GraphProvider[],
    catalogs: readonly DocsCatalog[],
  ) {
    const declarations = DocsLayout.declarations(providers);
    this.declared = new Map(declarations.map((d) => [d.kind, d]));
    this.rank = new Map(declarations.map((d, i) => [d.kind, i]));
    this.catalogs = new Map(catalogs.map((c) => [c.kind, c]));
    this.paths = this.pagePaths();
    this.hosts = this.hostsOf();
  }

  // Поставщики — по имени: порядок `providers` приложения на вывод не влияет.
  // Форма объявления сверяется: поставщик другой версии пакета мог прислать
  // иной контракт (утиная проверка вместо `instanceof`).
  private static declarations(
    providers: readonly GraphProvider[],
  ): GraphDocsKind[] {
    const sorted = [...providers].sort((a, b) =>
      DocsLayout.compareText(a.name, b.name),
    );
    return sorted.flatMap((provider) => {
      if (typeof provider.docs !== 'function') return [];
      const own = new Set(provider.kinds().nodes.map((spec) => spec.kind));
      const seen = new Set<string>();
      return provider.docs().map((item) => {
        const where = `docs() поставщика «${provider.name}»`;
        DocsLayout.checkShape(item, where);
        if (!own.has(item.kind)) {
          throw new DocsGenError(
            `${where}: вид «${item.kind}» не объявлен в его kinds().nodes`,
          );
        }
        if (seen.has(item.kind)) {
          throw new DocsGenError(
            `${where}: вид «${item.kind}» объявлен дважды`,
          );
        }
        seen.add(item.kind);
        return item;
      });
    });
  }

  private static checkShape(item: GraphDocsKind, where: string): void {
    const layout: unknown = item.layout;
    if (typeof item.kind !== 'string') {
      throw new DocsGenError(`${where}: у объявления нет строки kind`);
    }
    if (layout !== undefined && layout !== 'page' && layout !== 'row') {
      throw new DocsGenError(
        `${where}: у вида «${item.kind}» layout «${String(layout)}» — нужен 'page' или 'row'`,
      );
    }
    if (item.section !== undefined && typeof item.section !== 'function') {
      throw new DocsGenError(
        `${where}: у вида «${item.kind}» section — не функция`,
      );
    }
    if (item.section !== undefined && layout === 'row') {
      throw new DocsGenError(
        `${where}: у вида «${item.kind}» section при layout 'row' — раздел есть только у страницы`,
      );
    }
  }

  // По кодовым единицам, не `localeCompare`: порядок не зависит от локали.
  private static compareText(a: string, b: string): number {
    if (a === b) return 0;
    return a < b ? -1 : 1;
  }

  private layoutOf(kind: string): GraphDocsLayout {
    return this.declared.get(kind)?.layout ?? 'page';
  }

  isRoot(node: GraphNode): boolean {
    return node.parent === undefined;
  }

  catalogOf(node: GraphNode): DocsCatalog | undefined {
    return this.catalogFor(node.kind);
  }

  /** Каталог вида; вид без каталога — `undefined`. */
  catalogFor(kind: string): DocsCatalog | undefined {
    return this.catalogs.get(kind);
  }

  /** Узел со своим файлом: не корень, не строка, не строка каталога. */
  isPage(node: GraphNode): boolean {
    return (
      !this.isRoot(node) &&
      this.catalogOf(node) === undefined &&
      this.layoutOf(node.kind) === 'page'
    );
  }

  /** Путь страницы; у корня, строки и узла каталога — `undefined`. */
  pathOf(node: GraphNode): string | undefined {
    return this.paths.get(node.id);
  }

  /** Страницы по `id`. */
  pages(): readonly GraphNode[] {
    return this.graph.nodes().filter((node) => this.paths.has(node.id));
  }

  /** Раздел поставщика для страницы его вида; у строк раздела нет. */
  section(node: GraphNode): GraphDocsKind['section'] {
    return this.isPage(node)
      ? this.declared.get(node.kind)?.section
      : undefined;
  }

  /** Дом узла: страница, строка страницы-хозяина или каталога; не узел — `undefined`. */
  homeOf(id: string): DocsHome | undefined {
    const node = this.graph.node(id);
    if (node === undefined) return undefined;
    const page = this.paths.get(id);
    if (page !== undefined) return { path: page };
    if (this.isRoot(node)) return { path: DocsLayout.INDEX, fragment: id };
    const catalog = this.catalogOf(node);
    if (catalog !== undefined) return { path: catalog.path, fragment: id };
    return { path: this.hostPath(node), fragment: id };
  }

  /** Узлы, которые выводит страница или секция корня `host`: строки и ссылки на страницы. */
  hosted(host: GraphNode): readonly GraphNode[] {
    return this.graph
      .nodes()
      .filter(
        (node) =>
          this.hosts.get(node.id)?.id === host.id &&
          this.catalogOf(node) === undefined,
      );
  }

  /** Порядок видов на странице: объявленные — в порядке `docs()`, затем прочие по имени. */
  compareKinds(a: string, b: string): number {
    const [x, y] = [this.rank.get(a), this.rank.get(b)];
    if (x !== undefined && y !== undefined) return x - y;
    if (x !== undefined) return -1;
    if (y !== undefined) return 1;
    return DocsLayout.compareText(a, b);
  }

  private hostPath(node: GraphNode): string {
    const host = this.hosts.get(node.id);
    return (host && this.paths.get(host.id)) ?? DocsLayout.INDEX;
  }

  // Совпадение без учёта регистра — тоже коллизия: файловые системы macOS и
  // Windows регистр не различают.
  private pagePaths(): ReadonlyMap<string, string> {
    const paths = new Map<string, string>();
    const owners = new Map<string, string>();
    for (const node of this.graph.nodes()) {
      if (!this.isPage(node)) continue;
      const depth = GraphId.parse(node.id).segments.length;
      const path = depth === 2 ? `${node.id}/index.md` : `${node.id}.md`;
      const key = path.toLowerCase();
      const other = owners.get(key);
      if (other !== undefined) {
        throw new DocsGenError(
          `страницы узлов «${other}» и «${node.id}» ложатся в один путь ${path} (регистр не различается)`,
        );
      }
      owners.set(key, node.id);
      paths.set(node.id, path);
    }
    return paths;
  }

  // Узлы идут по `id`, родитель раньше детей: хозяин родителя уже известен.
  private hostsOf(): ReadonlyMap<string, GraphNode> {
    const hosts = new Map<string, GraphNode>();
    for (const node of this.graph.nodes()) {
      if (node.parent === undefined) continue;
      const parent = this.graph.node(node.parent);
      if (parent === undefined) continue;
      const host =
        this.isRoot(parent) || this.isPage(parent)
          ? parent
          : hosts.get(parent.id);
      if (host !== undefined) hosts.set(node.id, host);
    }
    return hosts;
  }
}
