import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import type { DebtEntry } from './debt-checker.types';
import { DebtRegistry } from './debt-registry';
import type {
  ArchDebt,
  DeviationInput,
  NodeDebt,
} from './deviation-registry.types';
import { SourceScan } from './source-scan';
import { Violation } from './violation';

/** Префикс ID долга кода: пакет — `DEBT`, проект — `<X>-DEBT`. */
const ID_PREFIX = /^(?:[A-Z]-)?DEBT$/;

/** Без узлов графа записи с Узлом молчат: приложение их не узнаёт. */
const NO_NODES: NodeDebt = { roots: [], ids: [], debtIds: new Set() };

/**
 * Отступления записями долга кода (D-111, D-120, ARC-12): запись с полем
 * Правило снимает нарушение с этим ID — слоя в файле из Места или правила
 * графа на узле из Узла, если ID разрешает отступление (`debt`). Запись
 * сверяет приложение, чьи файлы находит Место или чей корень графа открывает
 * Узел. Чистое сопоставление над памятью; диск — `read`.
 * @see src/arch/deviation-registry.test.ts
 */
export class DeviationRegistry {
  private readonly entries: readonly DebtEntry[];
  /** Пути файлов проекта от корня Места через `/`. */
  private readonly files: readonly string[];

  constructor(private readonly input: DeviationInput) {
    const registry = DebtRegistry.parse(input.md, input.idPrefix);
    this.entries = [...registry.entries.values()].filter((e) =>
      e.fields.has('Правило'),
    );
    this.files = input.files.map((file) => this.rel(file));
  }

  /** Реестр и `.ts`-файлы проекта с диска; неверный вход — исключение. */
  static read(debt: ArchDebt, project: string): DeviationRegistry {
    if (!ID_PREFIX.test(debt.idPrefix)) {
      throw new Error(
        `ArchApp.debt.idPrefix — DEBT или <X>-DEBT: ${debt.idPrefix}`,
      );
    }
    const root = resolve(debt.root);
    const dir = resolve(project);
    const scan = new SourceScan();
    if (!scan.inside(dir, root)) {
      throw new Error(`ArchApp.debt.root — ArchApp.project вне корня: ${dir}`);
    }
    const path = resolve(root, debt.code);
    if (!existsSync(path)) {
      throw new Error(`ArchApp.debt — нет реестра: ${path}`);
    }
    return new DeviationRegistry({
      md: readFileSync(path, 'utf8'),
      idPrefix: debt.idPrefix,
      root,
      files: scan.projectFiles(dir).map((file) => join(dir, file)),
    });
  }

  /**
   * Нарушения без снятых — в исходном порядке, затем ARC-12 по записям в
   * порядке реестра: Правило без ID, ID без разрешения, узел не найден, glob
   * Места или Узла, ничего не снявший. `debtIds` — доступы слоёв (Место),
   * `nodes` — узлы графа и правила графа с `debt` (Узел).
   */
  apply(
    violations: readonly Violation[],
    debtIds: ReadonlySet<string>,
    nodes: NodeDebt = NO_NODES,
  ): Violation[] {
    const removed = new Set<Violation>();
    const lines = this.entries.flatMap((entry) =>
      (entry.fields.has('Узел')
        ? this.matchNodes(entry, violations, nodes, debtIds, removed)
        : this.match(entry, violations, debtIds, nodes.debtIds, removed)
      ).map((message) => new Violation('ARC-12', `${entry.id}: ${message}`)),
    );
    return [...violations.filter((v) => !removed.has(v)), ...lines];
  }

  // Glob Места, не нашедший файлов проекта, — glob другого приложения с тем же
  // реестром: такой не сверяется, а запись без своих glob'ов молчит целиком.
  // ID правила графа с `debt` (`nodeIds`) по Месту не снимается — нужен Узел.
  private match(
    entry: DebtEntry,
    violations: readonly Violation[],
    debtIds: ReadonlySet<string>,
    nodeIds: ReadonlySet<string>,
    removed: Set<Violation>,
  ): string[] {
    const places = (entry.fields.get('Место') ?? []).filter((place) => {
      const glob = new Bun.Glob(place);
      return this.files.some((file) => glob.match(file));
    });
    if (places.length === 0) return [];
    const ids = entry.fields.get('Правило') ?? [];
    if (ids.length === 0) return ['поле Правило без ID'];
    const out = DeviationRegistry.refused(ids, debtIds, nodeIds, 'Месту');
    const allowed = ids.filter((id) => debtIds.has(id));
    if (allowed.length === 0) return out;
    for (const place of places) {
      const glob = new Bun.Glob(place);
      const found = violations.filter(
        (v) =>
          allowed.includes(v.rule) &&
          v.file !== undefined &&
          glob.match(this.rel(v.file)),
      );
      for (const v of found) removed.add(v);
      if (found.length === 0) {
        out.push(
          `отступление ${allowed.join(', ')} не нашло нарушения (\`${place}\`) — сними glob или закрой запись`,
        );
      }
    }
    return out;
  }

  // Glob Узла с первым сегментом не из корней графа — узел другого
  // приложения с тем же реестром: не сверяется (как Место без файлов).
  private matchNodes(
    entry: DebtEntry,
    violations: readonly Violation[],
    nodes: NodeDebt,
    layerIds: ReadonlySet<string>,
    removed: Set<Violation>,
  ): string[] {
    const globs = (entry.fields.get('Узел') ?? []).filter((glob) =>
      nodes.roots.includes(glob.split('/')[0] ?? ''),
    );
    if (globs.length === 0) return [];
    const ids = entry.fields.get('Правило') ?? [];
    if (ids.length === 0) return ['поле Правило без ID'];
    const out = DeviationRegistry.refused(ids, nodes.debtIds, layerIds, 'Узлу');
    const allowed = ids.filter((id) => nodes.debtIds.has(id));
    for (const pattern of globs) {
      const glob = new Bun.Glob(pattern);
      if (!nodes.ids.some((id) => glob.match(id))) {
        out.push(
          `узел \`${pattern}\` не найден — сними узел или закрой запись`,
        );
        continue;
      }
      if (allowed.length === 0) continue;
      const found = violations.filter(
        (v) =>
          allowed.includes(v.rule) &&
          v.node !== undefined &&
          glob.match(v.node),
      );
      for (const v of found) removed.add(v);
      if (found.length === 0) {
        out.push(
          `отступление ${allowed.join(', ')} не нашло нарушения (\`${pattern}\`) — сними узел или закрой запись`,
        );
      }
    }
    return out;
  }

  /**
   * ID записи без разрешения своего вида: разрешён по другому полю (`other`)
   * — «по <поле>», не разрешён нигде — без уточнения.
   */
  private static refused(
    ids: readonly string[],
    own: ReadonlySet<string>,
    other: ReadonlySet<string>,
    by: string,
  ): string[] {
    return ids
      .filter((id) => !own.has(id))
      .map((id) =>
        other.has(id)
          ? `правило ${id} по ${by} отступления не допускает — нарушение остаётся`
          : `правило ${id} отступления не допускает — нарушение остаётся`,
      );
  }

  private rel(path: string): string {
    return relative(this.input.root, path).split(sep).join('/');
  }
}
