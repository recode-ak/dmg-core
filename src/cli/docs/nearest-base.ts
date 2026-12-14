import { BaseCopies } from './base-copies';
import type { DocReport } from './doc-report';
import type { NearestBaseInput } from './docs.types';

const CORE = 'dmg-core';
/** Лист контура проекта: путь от `docs/product/` */
const PRODUCT_DIR = 'docs/product/';
/** Лист контура пакета: имя пакета и путь от его `docs/product/` */
const PACKAGE_SHEET_RE =
  /^node_modules\/((?:@[^/]+\/)?[^/]+)\/docs\/product\/(.+)$/;

/** Путь листа пакета на пути `rel` от его `docs/product/` */
const sheet = (pkg: string, rel: string) =>
  `node_modules/${pkg}/${PRODUCT_DIR}${rel}`;

/**
 * Ближайшая основа (DOC-10, `extending.md`, «Порядок чтения» и «Место»).
 * Документ дерева со строкой «Основа» на лист пакета под `docs/product/` —
 * нарушение, если у поставщика из `providers`, стоящего выше, есть лист на том
 * же пути. Документ проекта под `docs/product/` без «Основы» — нарушение, если
 * у ядра или поставщика есть лист на том же пути. Выше ядра — любой
 * поставщик; из двух поставщиков выше тот, чей лист цепочкой «Основы» ведёт на
 * лист другого; не определяется — молчит.
 * @see src/cli/docs/nearest-base.test.ts
 */
export class NearestBase {
  constructor(private readonly input: NearestBaseInput) {}

  report(into: DocReport): void {
    for (const doc of this.input.docs) {
      const marker = BaseCopies.marker(doc);
      if (!marker) {
        this.own(into, doc.path);
        continue;
      }
      const base = PACKAGE_SHEET_RE.exec(
        BaseCopies.basePath(doc, marker) ?? '',
      );
      const [pkg, rel] = [base?.[1], base?.[2]];
      if (pkg === undefined || rel === undefined) continue;
      const nearest = this.nearest(
        this.input.providers.filter(
          (other) => other !== pkg && this.above(other, pkg, rel),
        ),
        rel,
      );
      if (nearest === undefined) continue;
      into.add(
        'DOC-10',
        doc.path,
        marker.line,
        `основа — не ближайшая: у ${nearest} есть лист на том же пути — поправь «Основу» на ${sheet(nearest, rel)} (extending.md, «Порядок чтения»)`,
      );
    }
  }

  /** Свой лист проекта на пути листа пакета без «Основы» */
  private own(into: DocReport, path: string): void {
    if (!path.startsWith(PRODUCT_DIR)) return;
    const rel = path.slice(PRODUCT_DIR.length);
    const owner = this.nearest([CORE, ...this.input.providers], rel);
    if (owner === undefined) return;
    into.add(
      'DOC-10',
      path,
      undefined,
      `лист на пути листа ${owner} без «Основы»: впиши под заголовком «**Основа:**» на ${sheet(owner, rel)} и оставь только своё или перенеси лист на другой путь (extending.md, «Место»)`,
    );
  }

  /** Из пакетов с листом на пути `rel` — первый, выше которого нет другого */
  private nearest(pkgs: readonly string[], rel: string): string | undefined {
    const owners = pkgs.filter((pkg) => this.input.exists(sheet(pkg, rel)));
    return owners.find(
      (pkg) => !owners.some((other) => this.above(other, pkg, rel)),
    );
  }

  /**
   * `upper` стоит выше `lower` на пути `rel`: у `upper` есть лист, и `lower` —
   * ядро, а `upper` — нет, либо цепочка «Основы» от листа `upper` доходит до
   * листа `lower`.
   */
  private above(upper: string, lower: string, rel: string): boolean {
    if (upper === lower || !this.input.exists(sheet(upper, rel))) return false;
    if (lower === CORE) return true;
    const seen = new Set<string>();
    let path: string | undefined = sheet(upper, rel);
    while (path !== undefined && !seen.has(path)) {
      seen.add(path);
      const doc = this.input.read(path);
      const marker = doc && BaseCopies.marker(doc);
      path = doc && marker ? BaseCopies.basePath(doc, marker) : undefined;
      if (path !== undefined && PACKAGE_SHEET_RE.exec(path)?.[1] === lower) {
        return true;
      }
    }
    return false;
  }
}
