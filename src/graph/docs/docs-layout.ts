import type { Graph } from '../graph';
import type { GraphNode } from '../graph.types';
import { GraphId } from '../graph-id';
import type { GraphProvider } from '../graph-provider';
import { DocsCatalog } from './docs-catalog';
import { DocsGenError } from './docs-gen-error';
import type {
  GraphDocsCode,
  GraphDocsContext,
  GraphDocsKind,
  GraphDocsLayout,
} from './graph-docs.types';

/** Где живёт узел: файл и фрагмент строки; у страницы фрагмента нет. */
type DocsHome = { readonly path: string; readonly fragment?: string };

/**
 * Раскладка дерева состояния (D-121): объявления `docs()` поставщиков,
 * проверенные по их `kinds()`, и пути, зеркалящие `id`. Корень — секция
 * `index.md`; узел глубины 2 страничного вида — `<id>/index.md`, глубже —
 * `<id>.md`; строчный — строка на странице ближайшего предка со страницей;
 * вид каталога — строка файла каталога своей единицы. Фрагмент строки — `id`
 * без префикса хозяина файла (страницы или единицы); в `index.md` — полный
 * `id`: там строки разных корней. Коллизия путей — `DocsGenError`.
 * @see src/graph/docs/state-docs.test.ts
 */
export class DocsLayout {
  /** Страница L0: карта корней. */
  static readonly INDEX = 'index.md';

  private readonly declared: ReadonlyMap<string, GraphDocsKind>;
  private readonly rank: ReadonlyMap<string, number>;
  private readonly byKind: ReadonlyMap<string, DocsCatalog>;
  private readonly paths: ReadonlyMap<string, string>;
  private readonly catalogPaths: readonly string[];
  private readonly hosts: ReadonlyMap<string, GraphNode>;

  constructor(
    private readonly graph: Graph,
    providers: readonly GraphProvider[],
    catalogs: readonly DocsCatalog[],
  ) {
    const declarations = DocsLayout.declarations(providers);
    this.declared = new Map(declarations.map((d) => [d.kind, d]));
    this.rank = new Map(declarations.map((d, i) => [d.kind, i]));
    this.byKind = new Map(catalogs.map((c) => [c.kind, c]));
    this.paths = this.pagePaths();
    this.catalogPaths = this.catalogPathsOf();
    this.checkDirs([DocsLayout.INDEX, ...this.catalogPaths]);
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
      const where = `docs() поставщика «${provider.name}»`;
      const items: unknown = provider.docs();
      if (!Array.isArray(items)) {
        throw new DocsGenError(`${where}: вернул не массив объявлений`);
      }
      return items.map((item: unknown) => {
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
    DocsLayout.checkOwns(kind, owns, layout, section, where);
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
    return this.byKind.get(kind);
  }

  /** Каталоги в порядке объявления. */
  catalogs(): readonly DocsCatalog[] {
    return [...this.byKind.values()];
  }

  /** Файл каталога узла; узел не вида каталога — `undefined`. */
  catalogPathOf(node: GraphNode): string | undefined {
    return this.catalogOf(node)?.pathOf(DocsCatalog.unitOf(node.id));
  }

  /** Ключи свойств, которые раздел поставщика вывел сам; не страница — пусто. */
  owned(node: GraphNode): readonly string[] {
    if (!this.isPage(node)) return [];
    return this.declared.get(node.kind)?.owns ?? [];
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

  /**
   * Строки раздела поставщика для страницы его вида; у строк и видов без
   * `section` — пусто. Вызов — методом объявления: `section` вправе читать `this`.
   */
  section(node: GraphNode, context: GraphDocsContext): readonly string[] {
    if (!this.isPage(node)) return [];
    return this.declared.get(node.kind)?.section?.(node, context) ?? [];
  }

  /**
   * Пути к коду узла от объявления его вида, у страниц и строк; вид без
   * `code` или узел, который поставщик не ищет, — `undefined`. Вызов —
   * методом объявления, как `section`.
   */
  code(node: GraphNode, lookup: GraphDocsCode): readonly string[] | undefined {
    return this.declared.get(node.kind)?.code?.(node, lookup);
  }

  /**
   * Дом узла: страница, строка страницы-хозяина или файла каталога; не узел
   * — `undefined`. Фрагмент строки — `id` без префикса хозяина файла; в
   * `index.md` — полный `id`.
   */
  homeOf(id: string): DocsHome | undefined {
    const node = this.graph.node(id);
    if (node === undefined) return undefined;
    const page = this.paths.get(id);
    if (page !== undefined) return { path: page };
    if (this.isRoot(node)) return { path: DocsLayout.INDEX, fragment: id };
    const catalog = this.catalogPathOf(node);
    if (catalog !== undefined) {
      return {
        path: catalog,
        fragment: DocsLayout.tail(id, DocsCatalog.unitOf(id)),
      };
    }
    const host = this.hosts.get(id);
    const path = (host && this.paths.get(host.id)) ?? DocsLayout.INDEX;
    return {
      path,
      fragment:
        host === undefined || path === DocsLayout.INDEX
          ? id
          : DocsLayout.tail(id, host.id),
    };
  }

  // Узел, совпавший с хозяином (событие на глубине 2 — сама единица), хвоста
  // не имеет: пустой якорь не адресуем, поэтому — полный `id`.
  private static tail(id: string, owner: string): string {
    return id.startsWith(`${owner}/`) ? id.slice(owner.length + 1) : id;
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

  // Файл каталога единицы и страница узла с тем же последним сегментом
  // (`<единица>/events`) ложатся в один путь; так же файлы единиц, равных без
  // учёта регистра (`a/B`, `a/b`). Регистр не различается, как у страниц.
  private catalogPathsOf(): readonly string[] {
    const owners = new Map<string, string>();
    for (const [id, path] of this.paths) {
      owners.set(path.toLowerCase(), `страница «${id}» (${path})`);
    }
    const paths = [...this.byKind.values()]
      .flatMap((catalog) =>
        catalog.units(this.graph, this).map((unit) => catalog.pathOf(unit)),
      )
      .sort(DocsLayout.compareText);
    for (const path of paths) {
      const key = path.toLowerCase();
      const other = owners.get(key);
      if (other !== undefined) {
        throw new DocsGenError(
          `${other} и файл каталога ${path} ложатся в один путь (регистр не различается)`,
        );
      }
      owners.set(key, `файл каталога ${path}`);
    }
    return paths;
  }

  // Файл и каталог с одним путём: сегмент `id` допускает `.`, поэтому
  // страница `x` (`x.md`) и страница под узлом `x.md` (каталог `x.md/`)
  // сталкиваются; так же файлы дерева (`index.md`, файлы каталогов) с
  // каталогами страниц и файлов каталогов. Регистр не различается.
  private checkDirs(treeFiles: readonly string[]): void {
    const files = new Map<string, string>(
      treeFiles.map((path) => [path.toLowerCase(), `файл дерева ${path}`]),
    );
    for (const [id, path] of this.paths) {
      files.set(path.toLowerCase(), `страница «${id}» (${path})`);
    }
    const owners = [
      ...[...this.paths].map(([id, path]) => ({
        path,
        whose: `страницы «${id}» (${path})`,
      })),
      ...this.catalogPaths.map((path) => ({
        path,
        whose: `файла каталога ${path}`,
      })),
    ];
    for (const { path, whose } of owners) {
      const segments = path.toLowerCase().split('/').slice(0, -1);
      for (let end = 1; end <= segments.length; end++) {
        const dir = segments.slice(0, end).join('/');
        const file = files.get(dir);
        if (file === undefined) continue;
        throw new DocsGenError(
          `${file} и каталог ${dir}/ ${whose} ложатся в один путь (регистр не различается)`,
        );
      }
    }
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
