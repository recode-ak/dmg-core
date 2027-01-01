/** Сцена — что нарисовать: узлы, связи и полосы. Взгляды строят сцену, холст её показывает. */
export type Role =
  | 'person'
  | 'program'
  | 'data'
  | 'event'
  | 'message'
  | 'plain'
  | 'fault';

export type Shape =
  | 'card' // значок и подпись
  | 'planet' // круг данных, подпись под ним
  | 'hub' // круг с подписью внутри
  | 'chip' // короткий текст без значка
  | 'end' // исход
  | 'state'; // состояние

export type Glyph =
  | 'person'
  | 'button'
  | 'operation'
  | 'read'
  | 'bolt'
  | 'clock'
  | 'spark'
  | 'message'
  | 'screen'
  | 'data'
  | 'module'
  | 'fault'
  | 'stage'
  | 'end'
  | 'task'
  | 'app'
  | 'signal'
  | 'rule'
  | 'dot';

export interface SceneNode {
  /** Ключ сцены: у узла графа — его `id`, поэтому при смене взгляда узел перелетает, а не мигает. */
  readonly key: string;
  readonly id?: string;
  /** Центр. */
  x: number;
  y: number;
  readonly w: number;
  readonly h: number;
  readonly shape: Shape;
  readonly role: Role;
  readonly glyph?: Glyph;
  /** Номер вместо значка: порядок этапа. */
  readonly mark?: string;
  /** Тесный узел: поля по высоте меньше. */
  readonly dense?: boolean;
  readonly title: string;
  readonly sub?: string;
  /** Главный узел взгляда — залит цветом роли. */
  readonly main?: boolean;
  /** Пунктирный контур: вне программы или связи граф не знает. */
  readonly loose?: boolean;
  readonly pale?: boolean;
  readonly wave?: number;
  /** Кольцо вокруг круга: доли по ролям. */
  readonly ring?: readonly { readonly role: Role; readonly n: number }[];
}

export type Point = readonly [number, number];

export interface SceneEdge {
  readonly key: string;
  /** Концы — узлы; у `lane` концом бывает и рамка. */
  readonly from: string;
  readonly to: string;
  readonly role: Role;
  /** `side` — из боковой грани в боковую, `points` — места обхода; `bend` — дугой между центрами; `lane` — ломаная по `points`. */
  readonly style: 'side' | 'bend' | 'lane';
  readonly points?: readonly Point[];
  readonly bend?: number;
  readonly label?: string;
  readonly soft?: boolean;
  readonly width?: number;
  /** Видна вполсилы, пока на неё не навели. */
  readonly quiet?: boolean;
  /** Узел, который нажимают вместе с линией: её подпись. */
  readonly grip?: string;
  readonly arrow?: boolean;
  readonly wave?: number;
}

export interface Band {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly title: string;
  readonly note?: string;
  readonly role?: Role;
  readonly id?: string;
  /** Заголовок у нижнего края: сверху в полосу входят линии. */
  readonly foot?: boolean;
  /** Рамка сама — предмет рисунка: имя цветом текста, нажимается вся. */
  readonly main?: boolean;
  /** `box` — группа с заголовком внутри, `lane` — полоса, `head` — только заголовок колонки. */
  readonly kind: 'box' | 'lane' | 'head';
}

/** Как узел связан с выбранным: `in` — от узла к выбранному, `out` — от выбранного к узлу. */
export type Way = 'in' | 'out' | 'both';

/** Что подсветить вместе с выбранным: узлы, рамки и линии. */
export interface Trace {
  readonly nodes: ReadonlySet<string>;
  readonly edges: ReadonlySet<string>;
  /** Знак направления на узлах, к которым линий на рисунке нет. */
  readonly ways?: ReadonlyMap<string, Way>;
  /** Пометка на рамке вместо её `note`, пока светится этот след. */
  readonly notes?: ReadonlyMap<string, string>;
}

export interface Scene {
  readonly nodes: readonly SceneNode[];
  readonly edges: readonly SceneEdge[];
  readonly bands: readonly Band[];
  /** Что подсветить вокруг узла: соседей или весь путь в обе стороны. */
  readonly trace: 'near' | 'path';
  /** Свой след ключа — там, где по линиям его не собрать. */
  readonly traces?: ReadonlyMap<string, Trace>;
  /** Главное сцены: целиком не помещается читаемо — камера открывается здесь. */
  readonly focus?: string;
  /** Узлы появляются волнами по полю `wave`. */
  readonly waves?: boolean;
}

export interface BriefItem {
  readonly key?: string;
  readonly text: string;
  readonly note?: string;
}

export interface BriefSection {
  /** Узел сцены, о котором список: щелчок по нему оставляет в панели только этот список. */
  readonly key?: string;
  readonly title: string;
  readonly role?: Role;
  /** Оговорка к этому списку — на месте, а не внизу. */
  readonly hint?: string;
  readonly items: readonly BriefItem[];
}

/** Ответ словами рядом с рисунком; `caveats` — чего граф не знает. */
export interface Brief {
  readonly lead: string;
  readonly sections: readonly BriefSection[];
  readonly caveats: readonly string[];
}
