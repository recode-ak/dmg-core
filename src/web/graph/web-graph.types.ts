/** Переход этапа процесса или вложенного процесса: на этап либо в исход. */
export interface StageGoal {
  readonly to?: string;
  readonly outcome?: string;
}

interface Named {
  readonly name: string;
  readonly label: string;
}

/** Правило допуска: лист с подписью либо составное из `rules`. */
export interface PolicyProps {
  readonly label?: string;
  readonly op?: string;
  readonly rules?: readonly PolicyProps[];
}

/** Расписание задания; час, день недели и день месяца — по UTC, так его исполняет ядро. */
export interface Schedule {
  readonly kind?: string;
  readonly intervalMs?: number;
  readonly alignUtc?: boolean;
  readonly runAtStart?: boolean;
  readonly hour?: number;
  readonly minute?: number;
  /** 0 — воскресенье. */
  readonly weekday?: number;
  readonly day?: number;
}

/** Поля схемы: из неё странице нужны только имена и описания. */
export interface SchemaFields {
  readonly properties?: Readonly<
    Record<string, { readonly description?: string }>
  >;
}

/**
 * Свойства узлов, которые читает просмотрщик, — по видам `dmg-core` и `dmg-ui`.
 * Чужой вид может класть под тем же именем другое, поэтому свойство читается
 * только у своего вида.
 */
export interface NodeProps {
  // useCase
  readonly type?: string;
  readonly callers?: readonly string[];
  readonly policy?: PolicyProps;
  // job
  readonly schedule?: Schedule;
  // aggregate
  readonly statuses?: Readonly<Record<string, { readonly label?: string }>>;
  readonly transitions?: Readonly<
    Record<string, { readonly from: readonly string[]; readonly to: string }>
  >;
  // module
  readonly external?: boolean;
  /** Приложение, в котором живёт внешний модуль. */
  readonly ownerApp?: string;
  // process, processStage
  readonly stages?: readonly string[];
  readonly outcomes?: readonly Named[];
  readonly who?: readonly Named[];
  readonly outside?: boolean;
  readonly next?: readonly (StageGoal & { readonly when: string })[];
  readonly nested?: readonly {
    readonly process: string;
    readonly outcomes: readonly (StageGoal & { readonly name: string })[];
  }[];
  // story, notification и элементы управления
  readonly goal?: string;
  readonly start?: string;
  readonly recipients?: { readonly from?: string };
  /** Кому — словами автора: «Студенту», «Ментору потока». */
  readonly audience?: readonly string[];
  readonly confirm?: unknown;
  readonly confirmDescription?: unknown;
  readonly effect?: unknown;
  readonly hint?: unknown;
  // схемы входа операции и данных события
  readonly input?: SchemaFields;
  readonly payload?: SchemaFields;
  // event, error
  readonly name?: string;
  readonly kind?: string;
}

export interface WebNode {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly description: string;
  readonly parent?: string;
  readonly props: NodeProps;
}

export interface WebEdge {
  readonly kind: string;
  readonly from: string;
  readonly to: string;
}

export interface KindSpec {
  readonly kind: string;
  readonly label: string;
  readonly description: string;
}

/** Документ `graph.json` формата 1 — в той части, которую читает просмотрщик. */
export interface WebDocument {
  /** Страница собрана для сети; у ноутбучной признака нет */
  readonly open?: true;
  readonly app: { readonly name: string; readonly version: string };
  readonly providers: readonly {
    readonly name: string;
    readonly nodeKinds: readonly KindSpec[];
    readonly edgeKinds: readonly KindSpec[];
  }[];
  readonly nodes: readonly WebNode[];
  readonly edges: readonly WebEdge[];
}
