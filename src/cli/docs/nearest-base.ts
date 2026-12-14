import { BaseCopies } from './base-copies';
import type { DocReport } from './doc-report';
import type { NearestBaseInput } from './docs.types';

const CORE = 'dmg-core';
/** Лист контура проекта: путь от `docs/product/` */
export const PRODUCT_DIR = 'docs/product/';
/** Лист контура пакета: имя пакета и путь от его `docs/product/` */
const PACKAGE_SHEET_RE =
  /^node_modules\/((?:@[^/]+\/)?[^/]+)\/docs\/product\/(.+)$/;

/** Путь листа пакета на пути `rel` от его `docs/product/` */
function sheet(pkg: string, rel: string): string {
  return `node_modules/${pkg}/${PRODUCT_DIR}${rel}`;
}

/**
 * Ближайшая основа (DOC-10, `extending.md`, «Порядок чтения» и «Место»).
 * Документ дерева со строкой «Основа» на лист пакета под `docs/product/` —
 * нарушение, если у поставщика из `providers`, стоящего выше, есть лист на том
 * же пути. Документ проекта под `docs/product/` без «Основы» — нарушение, если
 * у ядра или поставщика есть лист на том же пути. Выше ядра — любой
 * поставщик; из двух поставщиков выше тот, чей лист цепочкой «Основы» ведёт на
 * лист другого, а не наоборот; не определяется — молчит. Верхних кандидатов
 * несколько — сообщение перечисляет их в порядке `providers`.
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
      const [first, ...more] = this.nearest(
        this.input.providers.filter((other) => this.above(other, pkg, rel)),
        rel,
      );
      if (first === undefined) continue;
      into.add(
        'DOC-10',
        doc.path,
        marker.line,
        more.length === 0
          ? `основа — не ближайшая: у ${first} есть лист на том же пути — поправь «Основу» на ${sheet(first, rel)} (extending.md, «Порядок чтения»)`
          : `основа — не ближайшая: лист на том же пути есть у ${[first, ...more].join(', ')} — поправь «Основу» на лист того из них, что стоит выше (extending.md, «Порядок чтения»)`,
      );
    }
  }

  /** Свой лист проекта на пути листа пакета без «Основы» */
  private own(into: DocReport, path: string): void {
    if (!path.startsWith(PRODUCT_DIR)) return;
    const rel = path.slice(PRODUCT_DIR.length);
    const owners = this.bases(rel);
    const [first, ...more] = owners;
    if (first === undefined) return;
    const target =
      more.length === 0
        ? `${first} без «Основы»: впиши под заголовком «**Основа:**» на ${sheet(first, rel)}`
        : `${owners.join(', ')} без «Основы»: впиши под заголовком «**Основа:**» на лист того из них, что стоит выше,`;
    into.add(
      'DOC-10',
      path,
      undefined,
      `лист на пути листа ${target} и оставь только своё или перенеси лист на другой путь (extending.md, «Место»)`,
    );
  }

  /**
   * Пакеты ближайшей основы листа на пути `rel` от `docs/product/`: ядро и
   * поставщики с листом, выше которых нет другого, в порядке `providers`;
   * листа нет ни у кого — пусто.
   */
  bases(rel: string): string[] {
    return this.nearest([CORE, ...this.input.providers], rel);
  }

  /** Из пакетов с листом на пути `rel` — те, выше которых нет другого, в порядке `pkgs` */
  private nearest(pkgs: readonly string[], rel: string): string[] {
    const owners = pkgs.filter((pkg) => this.input.exists(sheet(pkg, rel)));
    return owners.filter(
      (pkg) => !owners.some((other) => this.above(other, pkg, rel)),
    );
  }

  /** `upper` стоит выше `lower` на пути `rel`: доходит до него, а он до `upper` — нет */
  private above(upper: string, lower: string, rel: string): boolean {
    return this.reaches(upper, lower, rel) && !this.reaches(lower, upper, rel);
  }

  /**
   * `upper` доходит до `lower` на пути `rel`: у `upper` есть лист, и `lower` —
   * ядро, а `upper` — нет, либо цепочка «Основы» от листа `upper` доходит до
   * листа `lower`; повтор пути в цепочке (цикл) её обрывает.
   */
  private reaches(upper: string, lower: string, rel: string): boolean {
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
