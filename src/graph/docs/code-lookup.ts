import { toCamel } from '../../gen/naming';
import type { CodeFile, CodeLayout, CodeSearch } from './code-paths.types';
import type {
  GraphDocsCodeQuery,
  GraphDocsRootQuery,
} from './graph-docs.types';

/**
 * Поиск файлов кода одного узла по индексу `CodePaths`: слот — ровно один
 * файл под каталогом места; ноль или несколько — пусто и причина. Из
 * нескольких ничего не выбирается: угаданный путь хуже пропущенного.
 * @see src/graph/docs/code-paths.test.ts
 */
export class CodeLookup implements CodeSearch {
  /** Подстановка `{m}`: каталоги всех модулей сразу. */
  static readonly ANY_MODULE = '*';

  private readonly reasons: string[] = [];

  /** `layout` нет — файлы кода не читались, каждый обязательный слот — промах. */
  constructor(
    private readonly layout: CodeLayout | undefined,
    private readonly files: ReadonlyMap<string, readonly CodeFile[]>,
  ) {}

  /** Форма пути индекса и каталогов: `/`, без `./` в начале и `/` в конце. */
  static normalize(path: string): string {
    const slashed = path.replaceAll('\\', '/').replace(/^(\.\/)+/, '');
    const trimmed = slashed.replace(/\/+$/, '');
    return trimmed === '.' ? '' : trimmed;
  }

  /** Корень слоя домена: каталог домена до первого сегмента с модулем. */
  static domainRoot(layout: CodeLayout): string {
    const any = CodeLookup.ANY_MODULE;
    const segments = CodeLookup.normalize(layout.domainDir(any)).split('/');
    const wild = segments.findIndex((s) => s.includes(any));
    return (wild < 0 ? segments : segments.slice(0, wild)).join('/');
  }

  /** Подпапка корня слоя домена; корень — сам репозиторий — без `/`. */
  static inDomainRoot(layout: CodeLayout, within: string): string {
    const root = CodeLookup.domainRoot(layout);
    return CodeLookup.normalize(root === '' ? within : `${root}/${within}`);
  }

  find(query: GraphDocsCodeQuery | GraphDocsRootQuery): readonly string[] {
    const dir = this.dirOf(query);
    if (dir === undefined) return [];
    const found = (this.files.get(query.suffix) ?? [])
      .filter(
        ({ path, base }) =>
          (query.place === 'domainRoot'
            ? path.slice(0, Math.max(path.lastIndexOf('/'), 0)) === dir
            : dir === '' || path.startsWith(`${dir}/`)) &&
          (base === query.name || toCamel(base) === query.name),
      )
      .map(({ path }) => path)
      .sort();
    if (found.length === 1) return found;
    const file = `\`*.${query.suffix}.ts\` для «${query.name}»`;
    if (found.length > 1) {
      this.reasons.push(`несколько ${file}: ${found.join(', ')}`);
    } else if (query.optional !== true) {
      this.reasons.push(`нет ${file} под ${dir}`);
    }
    return [];
  }

  misses(): readonly string[] {
    return [...this.reasons];
  }

  // Слой не из `layers` — промах, а не исключение: поставщик мог объявить
  // слой, которого проект ещё не завёл.
  private dirOf(
    query: GraphDocsCodeQuery | GraphDocsRootQuery,
  ): string | undefined {
    const { layout } = this;
    if (layout === undefined) {
      if (query.optional !== true) {
        this.reasons.push(
          `нет \`*.${query.suffix}.ts\` для «${query.name}»: файлы кода не читались`,
        );
      }
      return undefined;
    }
    if (query.place === 'domainRoot') {
      return CodeLookup.inDomainRoot(layout, query.within);
    }
    const { place, module, within } = query;
    if (
      typeof place === 'object' &&
      !layout.layerNames().includes(place.layer)
    ) {
      this.reasons.push(`слой «${place.layer}» не задан в layers`);
      return undefined;
    }
    const dir =
      place === 'domain'
        ? layout.domainDir(module)
        : place === 'backend'
          ? layout.backendDir(module)
          : layout.layerDir(place.layer, module);
    return CodeLookup.normalize(
      within === undefined ? dir : `${dir}/${within}`,
    );
  }
}
