import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import type { Brief, Role, Scene } from '../scene/scene.types';
import type { MeasureAt } from '../scene/text';

export interface LensContext {
  readonly g: WebGraph;
  readonly measure: MeasureAt;
  /** Подробности для разработчика: `id`, виды, отказы и чтения. */
  readonly dev: boolean;
  /** Раскрытые группы соседей («ещё N»). */
  readonly expanded: ReadonlySet<string>;
  /** На сколько минут часы зрителя впереди UTC; нет поля — по часам этого компьютера. */
  readonly offset?: number;
}

export interface View {
  readonly scene: Scene;
  readonly brief: Brief;
  /** Что цвета значат на этом рисунке, если не то, что везде. */
  readonly legend?: Partial<Record<Role, string>>;
  /** Что значат линии, если не то, что везде: сплошная и пунктир. */
  readonly lines?: { readonly solid?: LineWords; readonly soft?: LineWords };
}

/** Слова о линиях: одни на все цвета или свои у цвета. */
export type LineWords = string | Partial<Record<Role, string>>;

export interface SubjectGroup {
  readonly title: string;
  readonly nodes: readonly WebNode[];
}

/** Переход к взгляду из панели узла: предмет и слова кнопки. */
export interface LensJump {
  readonly id: string;
  readonly text: string;
}

/** Ключ сцены и его подпись. */
export interface LensMark {
  readonly key: string;
  readonly label: string;
}

/**
 * Взгляд на граф: сцена и ответ словами. Новый взгляд — свой файл и строка в
 * `lenses.ts`; остальное — выбор предмета, переходы, вкладка — берётся отсюда.
 */
export interface Lens {
  /** Имя в адресе страницы. */
  readonly id: string;
  readonly tab: string;
  /** Вопрос взгляда; предмет подставляется после. */
  readonly question: string;
  /** Слова, которыми о взгляде спрашивают, кроме его вопроса, — для поиска. */
  readonly words?: string;
  /** Вкладка — под «Ещё», а не на виду. */
  readonly more?: boolean;
  /** Есть ли что показать; нет поля — решают предметы, нет и их — всегда. */
  available?(g: WebGraph): boolean;
  /** Предметы на выбор; нет — вопрос обо всём приложении. */
  subjects?(g: WebGraph): SubjectGroup[];
  /** Вес предмета: самый тяжёлый открывается первым. */
  weight?(g: WebGraph, node: WebNode): number;
  /** Чем взгляд ответит об узле; нет — не ведёт. */
  jump?(g: WebGraph, node: WebNode): LensJump | undefined;
  /** Что во взгляде ищут по имени, хотя узла графа у этого нет: роли, получатели. */
  marks?(g: WebGraph): readonly LensMark[];
  /** Ответ о связи или рамке сцены по её ключу. */
  detail?(g: WebGraph, key: string): Brief | undefined;
  build(ctx: LensContext, id: string): View;
}
