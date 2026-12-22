import { join, relative, sep } from 'node:path';
import type { AnyAppDef } from '../domain/contracts/app-def';
import type {
  AnyProcessDef,
  ProcessStage,
  ProcessTarget,
} from '../domain/process/process-def';
import { PROCESSES_DIR } from '../domain/process/processes-dir';
import { isKebab } from '../gen/naming';
import { DefIndex } from '../graph/def-index';
import { GraphId } from '../graph/graph-id';
import { SourceScan } from './source-scan';
import { TODO_TEXT } from './todo-text';
import { type ArchRule, Violation } from './violation';

/** Где лежат файлы процессов: проект и шаблон каталога домена с `{m}`. */
type ProcessFiles = { readonly project: string; readonly domain: string };

const SUFFIX = '.process.ts';
const MODULE = '{m}';

/** Узлы обхода этапов: этап и исход. */
const stageNode = (name: string): string => `>${name}`;
const outcomeNode = (name: string): string => `=${name}`;

/**
 * Проверки процессов приложения (D-168): MAN-17 (имена, этапы, пути, вложенные,
 * файлы), MAN-16 (занятое имя), MAN-01 (тексты). Ссылки и полноту держит `tsc`;
 * здесь они повторены для Def, собранных через широкий тип. Без `files` файлы
 * не сверяются.
 * @see src/arch/process-checker.test.ts
 */
export class ProcessChecker {
  private readonly index: DefIndex;

  constructor(
    private readonly app: AnyAppDef,
    private readonly files?: ProcessFiles,
  ) {
    this.index = DefIndex.from(app.modules);
  }

  /**
   * Одна причина — одна строка: одинаковые нарушения не повторяются, поэтому
   * Def, названный в составе дважды, проверяется словно один раз.
   */
  check(): Violation[] {
    return this.unique([
      ...this.checkNames(),
      ...this.app.processes.flatMap((p) => [
        ...this.checkTexts(p),
        ...this.checkProcess(p),
      ]),
      ...this.checkFiles(),
    ]);
  }

  /** `TODO` в текстах процессов — предупреждения MAN-01. */
  todos(): Violation[] {
    return this.unique(
      this.app.processes.flatMap((p) =>
        this.texts(p).flatMap(([field, text]) => {
          const trimmed = text.trim();
          if (!TODO_TEXT.test(trimmed)) return [];
          return this.violation(
            p,
            `${field} не заполнен — «${trimmed}»`,
            'MAN-01',
          );
        }),
      ),
    );
  }

  private unique(found: readonly Violation[]): Violation[] {
    return [...new Map(found.map((v) => [v.format(), v])).values()];
  }

  private violation(
    p: AnyProcessDef,
    message: string,
    rule: ArchRule = 'MAN-17',
  ): Violation {
    return new Violation(rule, `процесс ${p.name}: ${message}`);
  }

  /** MAN-16: узлами графа становятся все модули замыкания и все процессы. */
  private checkNames(): Violation[] {
    const taken = new Map<string, string>(
      this.index.modules.map((m) => [m.name, `модуль ${m.name}`]),
    );
    return this.app.processes.flatMap((p) => {
      const title = `процесс ${p.name}`;
      const known = taken.get(p.name);
      if (known === undefined) {
        taken.set(p.name, title);
        return [];
      }
      return new Violation(
        'MAN-16',
        `${known} и ${title}: одно имя «${p.name}» в приложении`,
      );
    });
  }

  /** Тексты процесса с названиями полей — общие для пустых и `TODO`. */
  private texts(p: AnyProcessDef): (readonly [string, string])[] {
    const stages = Object.entries(p.stages);
    return [
      ['label', p.label],
      ['description', p.description],
      ...Object.entries(p.actors).map(
        ([name, label]) => [`участник ${name}`, label] as const,
      ),
      ...Object.entries<string>(p.outcomes).map(
        ([name, label]) => [`исход ${name}`, label] as const,
      ),
      ...stages.flatMap(([name, stage]) => [
        [`label этапа ${name}`, stage.label] as const,
        [`description этапа ${name}`, stage.description] as const,
        ...stage.next.map((t) => [`when этапа ${name}`, t.when] as const),
      ]),
    ];
  }

  private checkTexts(p: AnyProcessDef): Violation[] {
    return this.texts(p)
      .filter(([, text]) => text.trim() === '')
      .map(([field]) => this.violation(p, `пустой ${field}`, 'MAN-01'));
  }

  private checkProcess(p: AnyProcessDef): Violation[] {
    return [
      ...this.checkSegments(p),
      ...this.checkStages(p),
      ...(this.nestsItself(p) ? [this.violation(p, 'вложен сам в себя')] : []),
    ];
  }

  /**
   * Имя процесса — kebab: оно же имя файла, по нему находится «Код:». Имена
   * этапов и исходов станут сегментами `id` графа; с цифры — ключ-число встал бы первым и
   * молча сменил начало.
   */
  private checkSegments(p: AnyProcessDef): Violation[] {
    const out: Violation[] = [];
    if (!isKebab(p.name)) {
      out.push(this.violation(p, 'имя — не kebab-case'));
    }
    const names = [
      ...Object.keys(p.stages).map((name) => [name, 'этап'] as const),
      ...Object.keys(p.outcomes).map((name) => [name, 'исход'] as const),
    ];
    for (const [name, what] of names) {
      const title = `имя «${name}» (${what})`;
      if (!GraphId.isSegment(name)) {
        out.push(this.violation(p, `${title} — не сегмент id графа`));
      }
      if (/^\d/.test(name)) {
        out.push(this.violation(p, `${title} начинается с цифры`));
      }
    }
    return out;
  }

  private checkStages(p: AnyProcessDef): Violation[] {
    const stages = Object.entries(p.stages);
    if (stages.length === 0) return [this.violation(p, 'нет этапов')];
    return [
      ...stages.flatMap(([name, stage]) =>
        this.stageFaults(p, stage).map((fault) =>
          this.violation(p, `этап ${name} — ${fault}`),
        ),
      ),
      ...this.checkPaths(p),
    ];
  }

  private stageFaults(p: AnyProcessDef, stage: ProcessStage): string[] {
    return [
      ...this.contentFaults(stage),
      ...this.actorFaults(p, stage),
      ...this.operationFaults(stage),
      ...this.transitionFaults(p, stage),
      ...this.nestedFaults(p, stage),
    ];
  }

  private contentFaults(stage: ProcessStage): string[] {
    const filled = stage.operations.length > 0 || stage.nested !== undefined;
    if (stage.outside && filled) {
      return ['вне программы, но с операциями или вложенным'];
    }
    if (!stage.outside && !filled) {
      return ['нет ни операций, ни вложенного, ни пометки outside'];
    }
    return [];
  }

  private actorFaults(p: AnyProcessDef, stage: ProcessStage): string[] {
    return stage.who.flatMap((actor, i) => [
      ...(Object.hasOwn(p.actors, actor)
        ? []
        : [`участника ${actor} нет в actors`]),
      ...(stage.who.indexOf(actor) === i ? [] : [`участник ${actor} дважды`]),
    ]);
  }

  /** Модуль из замыкания не из состава уже назван MAN-15. */
  private operationFaults(stage: ProcessStage): string[] {
    return stage.operations.flatMap((op, i) => {
      if (stage.operations.indexOf(op) !== i) {
        return [`операция ${op.name} дважды`];
      }
      const owner = this.index.moduleOf(op);
      if (owner === undefined) {
        return [`операция ${op.name} не из модулей приложения`];
      }
      return owner.external
        ? [`операция ${op.name} — внешнего модуля ${owner.name}`]
        : [];
    });
  }

  private transitionFaults(p: AnyProcessDef, stage: ProcessStage): string[] {
    const seen = new Set<string>();
    return stage.next.flatMap((t) => {
      const key = JSON.stringify([t.when, t.to, t.outcome]);
      const repeated = seen.has(key);
      seen.add(key);
      return [
        ...(repeated ? [`переход «${t.when}» дважды`] : []),
        ...this.targetFaults(p, t),
      ];
    });
  }

  private nestedFaults(p: AnyProcessDef, stage: ProcessStage): string[] {
    if (stage.nested === undefined) return [];
    const { process: inner, outcomes } = stage.nested;
    return [
      ...(this.app.processes.includes(inner)
        ? []
        : [`вложенный процесс ${inner.name} не в AppDef.processes`]),
      ...Object.keys(inner.outcomes)
        .filter((name) => !Object.hasOwn(outcomes, name))
        .map((name) => `исход ${name} процесса ${inner.name} без продолжения`),
      ...Object.entries(outcomes).flatMap(([name, target]) => [
        ...(Object.hasOwn(inner.outcomes, name)
          ? []
          : [`у процесса ${inner.name} нет исхода ${name}`]),
        ...this.targetFaults(p, target),
      ]),
    ];
  }

  private targetFaults(p: AnyProcessDef, target: ProcessTarget): string[] {
    if (target.to !== undefined) {
      return Object.hasOwn(p.stages, target.to)
        ? []
        : [`этапа ${target.to} нет`];
    }
    return Object.hasOwn(p.outcomes, target.outcome)
      ? []
      : [`исхода ${target.outcome} нет`];
  }

  /**
   * Достижимость от первого этапа и выход из каждого — по `next` и
   * продолжениям вложенного; цель в никуда пути не даёт: такого этапа нет
   * среди узлов, а такого исхода — среди исходов процесса.
   */
  private checkPaths(p: AnyProcessDef): Violation[] {
    const exits = new Map<string, readonly string[]>(
      Object.entries(p.stages).map(([name, stage]) => [
        stageNode(name),
        [...stage.next, ...Object.values(stage.nested?.outcomes ?? {})].map(
          (t) =>
            t.to === undefined ? outcomeNode(t.outcome) : stageNode(t.to),
        ),
      ]),
    );
    const reach = (from: string) =>
      this.reach([from], (node) => exits.get(node) ?? []);
    const names = Object.keys(p.stages);
    const outcomes = Object.keys(p.outcomes);
    const fromStart = reach(stageNode(names[0] ?? ''));
    return [
      ...names.flatMap((name) => {
        const node = stageNode(name);
        const ahead = reach(node);
        return [
          ...(fromStart.has(node)
            ? []
            : [this.violation(p, `этап ${name} недостижим от начала`)]),
          ...(outcomes.some((o) => ahead.has(outcomeNode(o)))
            ? []
            : [
                this.violation(
                  p,
                  `из этапа ${name} нет пути ни к одному исходу`,
                ),
              ]),
        ];
      }),
      ...outcomes
        .filter((name) => !fromStart.has(outcomeNode(name)))
        .map((name) => this.violation(p, `исход ${name} недостижим от начала`)),
    ];
  }

  private nestsItself(p: AnyProcessDef): boolean {
    const nested = (of: AnyProcessDef) =>
      Object.values(of.stages).flatMap((s) =>
        s.nested === undefined ? [] : [s.nested.process],
      );
    return this.reach(nested(p), nested).has(p);
  }

  /** Всё достижимое из `from`, сами начальные — тоже; круги не зацикливают. */
  private reach<T>(
    from: readonly T[],
    next: (node: T) => readonly T[],
  ): ReadonlySet<T> {
    const seen = new Set(from);
    // Set обходится вместе с тем, что добавлено по ходу.
    for (const node of seen) {
      for (const ahead of next(node)) seen.add(ahead);
    }
    return seen;
  }

  /**
   * Процесс ↔ файл `<имя>.process.ts` прямо в `processes/` корня слоя домена
   * (каталога шаблона до сегмента с `{m}`). Не на месте — файл в корне, в
   * подпапке `processes/` и под шаблоном домена; прочее под корнем — чужие
   * слои (`packages/{m}/domain`: реализации рядом) и не сверяется.
   */
  private checkFiles(): Violation[] {
    if (this.files === undefined) return [];
    const parts = this.files.domain.split(sep);
    const at = parts.findIndex((part) => part.includes(MODULE));
    const root = parts.slice(0, at).join(sep);
    const inModule = new Bun.Glob(
      `${parts.slice(at).join('/').replaceAll(MODULE, '*')}/**`,
    );
    const found = new SourceScan().processFiles(root);
    const { project } = this.files;
    const path = (file: string) =>
      relative(project, join(root, file)).split(sep).join('/');
    const home = `${PROCESSES_DIR}/`;
    const names = new Set(this.app.processes.map((p) => p.name));

    const missing = this.app.processes
      .filter((p) => isKebab(p.name))
      .filter((p) => !found.includes(`${home}${p.name}${SUFFIX}`))
      .map((p) =>
        this.violation(p, `нет файла ${path(`${home}${p.name}${SUFFIX}`)}`),
      );
    const extra = found.flatMap((file) => {
      const fault = (message: string) =>
        new Violation('MAN-17', `файл ${path(file)}: ${message}`);
      const name = file.startsWith(home) ? file.slice(home.length) : undefined;
      if (name !== undefined && !name.includes('/')) {
        return names.has(name.slice(0, -SUFFIX.length))
          ? []
          : [fault('процесса с таким именем нет в AppDef.processes')];
      }
      const misplaced =
        !file.includes('/') || name !== undefined || inModule.match(file);
      return misplaced
        ? [fault(`процесс лежит прямо в ${path(PROCESSES_DIR)}/, без подпапок`)]
        : [];
    });
    return [...missing, ...extra];
  }
}
