import type {
  Point,
  Scene,
  SceneEdge,
  SceneNode,
} from '../../scene/scene.types';
import { SUB, TITLE } from '../../scene/text';
import { isInside, type Trace, traceOf } from '../../scene/trace';
import type { Shot } from '../../tour/tour.types';
import type { Theme } from '../theme';
import { clamp, ease, mix } from './curves';
import { LinePainter } from './line-painter';
import type { Camera, Frame, Insets, Live } from './live.types';
import { NodePainter } from './node-painter';
import { Pen } from './pen';
import { type Hands, listenPointer, type Target } from './pointer';
import { route } from './route';

export interface StageEvents {
  /** Щелчок по узлу, связи или рамке; по пустому месту — `undefined`. */
  select(target: Target | undefined): void;
  open(node: SceneNode): void;
}

/** Линия этого кадра: точки и насколько она видна. */
interface Drawn {
  readonly edge: SceneEdge;
  readonly points: readonly Point[];
  readonly lit: boolean;
  readonly alpha: number;
}

type Area = Omit<Frame, 'a'>;

/** Перелёт узлов и камеры и шаг волны, мс. */
const MOVE = 620;
const WAVE = 330;
/** Перелёт камеры и узлов в показе: медленнее, чтобы зал успел проследить. */
const GLIDE = 1100;
/** Крупнее этого камера не подъезжает: сцена целиком и кадр показа. */
const CLOSE = { scene: 1.45, shot: 1.7 };
/** При таком масштабе в кадр показа берётся всё освещённое. */
const WIDE = 0.9;
/** Мельче этого текст первого кадра не бывает, px экрана. */
const LEAST = 11;
/** Поле вокруг кадра показа, в единицах сцены: соседи видны краем. */
const AIR = 44;
/** Круг огонька по подсвеченной линии, мс. */
const LAP = 1300;
/** Шаг подписи планеты под кругом. */
const CAPTION = 36;

const FRAME_FIELDS = ['x', 'y', 'w', 'h', 'a'] as const;

/**
 * Холст: показывает сцену, перевозит узлы между сценами, ведёт камеру и
 * подсветку. О графе приложения не знает.
 */
export class Stage implements Hands {
  private readonly pen: Pen;
  private readonly nodes: NodePainter;
  private readonly lines: LinePainter;
  private readonly calm = matchMedia(
    '(prefers-reduced-motion: reduce)',
  ).matches;
  private live = new Map<string, Live>();
  private scene: Scene = { nodes: [], edges: [], bands: [], trace: 'near' };
  private camera: Camera = { x: 0, y: 0, k: 1 };
  private aim: { from: Camera; to: Camera; at: number } | undefined;
  private shot: Shot | undefined;
  private shownAt = 0;
  private revealFrom = 0;
  private revealing = false;
  private lit: Trace | undefined;
  private litAt = 0;
  private hovered: string | undefined;
  private picked: string | undefined;
  private pointed: string | undefined;
  private insets: Insets = { left: 0, top: 0, right: 0, bottom: 0 };
  private readonly labels = new Map<string, Frame>();
  private frame = 0;
  private size = { w: 0, h: 0 };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly events: StageEvents,
  ) {
    this.pen = new Pen(canvas);
    this.nodes = new NodePainter(this.pen);
    this.lines = new LinePainter(this.pen);
    listenPointer(canvas, this);
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  get measure() {
    return this.pen.measure;
  }

  dress(theme: Theme): void {
    this.pen.theme = theme;
    this.wake();
  }

  leave(insets: Insets): void {
    this.insets = insets;
  }

  /** Новая сцена: общие узлы перелетают, новые выходят из `origin`, лишние гаснут; `shot` — сразу с кадром показа. */
  show(scene: Scene, origin?: string, shot?: Shot): void {
    const source = origin ? this.live.get(origin)?.now : undefined;
    const next = new Map<string, Live>();
    for (const node of scene.nodes) {
      next.set(node.key, this.arrive(node, this.live.get(node.key), source));
    }
    for (const [key, old] of this.live) {
      if (next.has(key) || old.now.a < 0.05) continue;
      const { now } = old;
      const to = { ...now, w: now.w * 0.8, h: now.h * 0.8, a: 0 };
      next.set(key, { ...old, from: { ...now }, to, leaving: true });
    }
    this.live = next;
    this.scene = scene;
    this.labels.clear();
    this.shownAt = performance.now();
    this.hovered = undefined;
    this.picked = undefined;
    this.pointed = undefined;
    // Кадр со светом сам говорит, что видно; без него волны идут и в показе.
    this.revealing = Boolean(scene.waves) && !this.calm && !shot?.lit;
    this.revealFrom = this.shownAt + (this.revealing ? 260 : 0);
    this.direct(shot);
  }

  /** Кадр показа на той же сцене: свет, огоньки и камера; `undefined` — показ окончен. */
  direct(shot: Shot | undefined): void {
    this.shot = shot;
    this.lit = undefined;
    this.relight();
    this.fit();
  }

  /** Проиграть волны заново. */
  replay(): void {
    for (const live of this.live.values()) live.kept = false;
    this.revealing = true;
    this.revealFrom = performance.now() + 150;
    this.wake();
  }

  pick(key: string | undefined): void {
    this.picked = key;
    this.relight();
  }

  /** Подсветка из боковой панели. */
  point(key: string | undefined): void {
    this.pointed = key && this.has(key) ? key : undefined;
    this.relight();
  }

  has(key: string): boolean {
    const { nodes, edges, bands } = this.scene;
    return [nodes, edges, bands].some((all) => all.some((x) => x.key === key));
  }

  /** Ставит камеру на сцену: целиком, а если текст станет мельче читаемого — на главное. */
  fit(animate = true, whole = this.shot !== undefined): void {
    const { left, top, right, bottom } = this.insets;
    const w = this.size.w - left - right - 48;
    const h = this.size.h - top - bottom - 40;
    const near = (b: Area): number => Math.min(w / b.w, h / b.h);
    // Всё освещённое помещается крупно — в кадре оно всё, а не только новое.
    const lit = this.shot?.frame && this.bounds(this.shot.lit?.nodes);
    const box =
      lit && near(lit) >= WIDE
        ? lit
        : (this.bounds(this.shot?.frame) ?? this.bounds());
    if (!box || this.size.w === 0) return;
    const close = this.shot ? CLOSE.shot : CLOSE.scene;
    const all = clamp(near(box), 0.3, close);
    const k = whole ? all : Math.max(all, LEAST / this.finest);
    const main = this.scene.nodes.find((n) => n.key === this.scene.focus);
    const at = (from: number, size: number, room: number, want: number) => {
      const spare = Math.max(0, size - room / k) / 2;
      return from + size / 2 + clamp(want - from - size / 2, -spare, spare);
    };
    const x = at(box.x, box.w, w, main?.x ?? box.x + box.w / 2);
    const y = at(box.y, box.h, h, main?.y ?? box.y);
    this.fly(
      { k, x: left + 24 + w / 2 - x * k, y: top + 20 + h / 2 - y * k },
      animate,
    );
  }

  /** Самый мелкий текст сцены. */
  private get finest(): number {
    return this.scene.nodes.some((n) => n.sub) ? SUB : TITLE;
  }

  zoom(factor: number): void {
    const { left, right } = this.insets;
    const x = left + (this.size.w - left - right) / 2;
    this.zoomAt(factor, { x, y: this.size.h / 2 }, true);
  }

  /** Экранные координаты узла — для снимков и проверок. */
  whereIs(key: string): { x: number; y: number } | undefined {
    const to = this.live.get(key)?.to;
    const { x, y, k } = this.camera;
    return to && { x: to.x * k + x, y: to.y * k + y };
  }

  // ─── Руки: что нашлось под указателем и что с ним делают ───

  targetAt(x: number, y: number): Target | undefined {
    const at = this.world(x, y);
    const node = this.nodeAt(at)?.node;
    if (node) return { what: 'node', key: node.key, id: node.id };
    const edge = this.edgeAt(at);
    if (edge) return { what: 'edge', key: edge.key, id: undefined };
    const band = this.scene.bands.find(
      (b) =>
        b.kind === 'box' &&
        at[0] > b.x &&
        at[0] < b.x + b.w &&
        at[1] > b.y &&
        at[1] < b.y + 30,
    );
    return band && { what: 'band', key: band.key, id: band.id };
  }

  hover(key: string | undefined): void {
    if (key === this.hovered) return;
    this.hovered = key;
    this.relight();
  }

  /** Тащит узел или весь холст; отдаёт, как двигать дальше. */
  grab(x: number, y: number): (dx: number, dy: number) => void {
    const live = this.nodeAt(this.world(x, y));
    const { camera } = this;
    this.aim = undefined;
    if (!live) {
      return (dx, dy) => {
        this.camera = { ...camera, x: camera.x + dx, y: camera.y + dy };
        this.wake();
      };
    }
    const start = { x: live.now.x, y: live.now.y };
    return (dx, dy) => {
      for (const at of [live.from, live.to, live.now]) {
        at.x = start.x + dx / camera.k;
        at.y = start.y + dy / camera.k;
      }
      this.wake();
    };
  }

  click(x: number, y: number): void {
    this.events.select(this.targetAt(x, y));
  }

  doubleClick(x: number, y: number): void {
    const node = this.nodeAt(this.world(x, y))?.node;
    if (node) this.events.open(node);
  }

  pan(dx: number, dy: number): void {
    const { x, y, k } = this.camera;
    this.fly({ k, x: x + dx, y: y + dy }, false);
  }

  zoomAt(factor: number, at: { x: number; y: number }, animate = false): void {
    const c = this.aim?.to ?? this.camera;
    const k = clamp(c.k * factor, 0.2, 3);
    this.fly(
      {
        k,
        x: at.x - ((at.x - c.x) / c.k) * k,
        y: at.y - ((at.y - c.y) / c.k) * k,
      },
      animate,
    );
  }

  private world(x: number, y: number): Point {
    const { camera } = this;
    return [(x - camera.x) / camera.k, (y - camera.y) / camera.k];
  }

  private nodeAt([x, y]: Point): Live | undefined {
    return [...this.live.values()].reverse().find(({ node, now, leaving }) => {
      const planet = node.shape === 'planet';
      const half = Math.max(now.w / 2, planet ? 40 : 0) + 3;
      const below = planet ? 26 : 3;
      return (
        !leaving &&
        Math.abs(x - now.x) <= half &&
        y >= now.y - now.h / 2 - 3 &&
        y <= now.y + now.h / 2 + below
      );
    });
  }

  private edgeAt([x, y]: Point): SceneEdge | undefined {
    const near = 7 / this.camera.k + 3;
    return this.scene.edges.find((edge) => {
      if (edge.style !== 'bend') return false;
      const label = this.labels.get(edge.key);
      return (
        this.route(edge)?.some((p) => Math.hypot(p[0] - x, p[1] - y) < near) ||
        (label !== undefined &&
          Math.abs(label.x - x) < label.w / 2 &&
          Math.abs(label.y - y) < label.h / 2)
      );
    });
  }

  // ─── Сцена и камера ───

  private arrive(
    node: SceneNode,
    old: Live | undefined,
    source: Frame | undefined,
  ): Live {
    const to = { x: node.x, y: node.y, w: node.w, h: node.h, a: 1 };
    const stays = old !== undefined && !old.leaving;
    const from = stays
      ? { ...old.now }
      : {
          x: mix(node.x, source?.x ?? node.x, 0.35),
          y: mix(node.y, source?.y ?? node.y, 0.35),
          w: node.w * 0.7,
          h: node.h * 0.7,
          a: 0,
        };
    const kept = stays && old.now.a > 0.5;
    return { node, from, to, now: { ...from }, leaving: false, kept };
  }

  private fly(to: Camera, animate: boolean): void {
    if (animate && !this.calm) {
      this.aim = { from: this.camera, to, at: performance.now() };
    } else {
      this.camera = to;
      this.aim = undefined;
    }
    this.wake();
  }

  /** Рамка сцены или только названных ключей. */
  private bounds(keys?: ReadonlySet<string>): Area | undefined {
    const { nodes, bands, edges } = this.scene;
    const seen = (key: string): boolean => keys?.has(key) ?? true;
    const boxes = [
      ...nodes
        .filter((n) => seen(n.key))
        .map((n) => ({
          x: n.x - n.w / 2,
          y: n.y - n.h / 2,
          r: n.x + n.w / 2,
          b: n.y + n.h / 2 + (n.shape === 'planet' ? CAPTION : 0),
        })),
      ...bands
        .filter((b) => seen(b.key))
        .map((b) => ({
          x: b.x,
          y: b.y,
          r: b.x + b.w,
          b: b.y + b.h,
        })),
      ...edges
        .filter((e) => seen(e.from) && seen(e.to))
        .flatMap((e) =>
          (e.points ?? []).map(([x, y]) => ({ x, y, r: x, b: y })),
        ),
    ];
    if (boxes.length === 0) return undefined;
    const air = keys ? AIR : 0;
    const x = Math.min(...boxes.map((b) => b.x)) - air;
    const y = Math.min(...boxes.map((b) => b.y)) - air;
    const w = Math.max(...boxes.map((b) => b.r)) + air - x;
    const h = Math.max(...boxes.map((b) => b.b)) + air - y;
    return { x, y, w, h };
  }

  /** Холст меняет размер вместе со страницей; тот же размер — ничего не сдвигается. */
  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const ratio = devicePixelRatio || 1;
    const same = this.canvas.width === Math.round(w * ratio);
    if (same && w === this.size.w && h === this.size.h) return;
    this.canvas.width = Math.round(w * ratio);
    this.canvas.height = Math.round(h * ratio);
    this.pen.even();
    this.size = { w, h };
    this.fit(false);
  }

  private relight(): void {
    const key = this.hovered ?? this.pointed ?? this.picked;
    const next = key ? traceOf(this.scene, key) : this.shot?.lit;
    if (next && !this.lit) this.litAt = performance.now();
    this.lit = next;
    this.wake();
  }

  private route(edge: SceneEdge): readonly Point[] | undefined {
    const from = this.live.get(edge.from);
    const to = this.live.get(edge.to);
    return from && to ? route(edge, from, to) : undefined;
  }

  // ─── Кадр ───

  private wake(): void {
    if (this.frame === 0) {
      this.frame = requestAnimationFrame((now) => this.draw(now));
    }
  }

  private draw(now: number): void {
    this.frame = 0;
    const moved = this.calm ? 1 : clamp((now - this.shownAt) / this.pace);
    const flying = this.moveCamera(now);
    const wave = this.waveAt(now);
    this.moveNodes(moved, wave);
    this.clear();
    const soft = clamp((moved - 0.45) / 0.55);
    for (const band of this.scene.bands) {
      this.lines.band(band, soft * this.bandLight(band));
    }
    const drawn = this.drawnEdges(soft, wave);
    for (const d of drawn) {
      this.lines.edge(d.edge, d.points, d.alpha, d.lit);
    }
    this.drawNodes();
    this.drawLabels(drawn);
    const running = this.drawComets(drawn, now, wave);
    if (moved < 1 || flying || running) this.wake();
  }

  private get pace(): number {
    return this.shot ? GLIDE : MOVE;
  }

  private moveCamera(now: number): boolean {
    if (!this.aim) return false;
    const { from, to, at } = this.aim;
    const t = clamp((now - at) / this.pace);
    const e = ease(t);
    this.camera = {
      x: mix(from.x, to.x, e),
      y: mix(from.y, to.y, e),
      k: mix(from.k, to.k, e),
    };
    if (t >= 1) this.aim = undefined;
    return t < 1;
  }

  /** До какой волны дошёл показ; не идёт — видны все. */
  private waveAt(now: number): number {
    if (!this.revealing) return Number.POSITIVE_INFINITY;
    const waves = this.scene.nodes.map((n) => n.wave ?? 0);
    const at = (now - this.revealFrom) / WAVE + Math.min(0, ...waves);
    if (at > Math.max(0, ...waves) + 2) this.revealing = false;
    return at;
  }

  private moveNodes(moved: number, wave: number): void {
    const e = ease(moved);
    for (const [key, live] of this.live) {
      for (const f of FRAME_FIELDS) {
        live.now[f] = mix(live.from[f], live.to[f], e);
      }
      if (live.leaving) {
        live.now.a = live.from.a * (1 - clamp(moved * 2.2));
        if (moved >= 1) this.live.delete(key);
      } else if (!live.kept) {
        live.now.a *= clamp(wave - (live.node.wave ?? 0) + 0.35);
      }
    }
  }

  private clear(): void {
    const { ctx, theme } = this.pen;
    const ratio = devicePixelRatio || 1;
    const { x, y, k } = this.camera;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = theme.paper;
    ctx.fillRect(0, 0, this.size.w, this.size.h);
    this.lines.dots(this.camera, this.size);
    ctx.setTransform(ratio * k, 0, 0, ratio * k, ratio * x, ratio * y);
  }

  private bandLight(band: Scene['bands'][number]): number {
    const { lit } = this;
    if (!lit) return 1;
    const touched = this.scene.nodes.some(
      (n) => lit.nodes.has(n.key) && isInside(n, band),
    );
    return touched ? 1 : 0.35;
  }

  /** Насколько видно то, что вне света: в показе — едва. */
  private get dusk(): { node: number; line: number } {
    return this.shot ? { node: 0.12, line: 0.03 } : { node: 0.22, line: 0.07 };
  }

  private drawnEdges(soft: number, wave: number): Drawn[] {
    const drawn = this.scene.edges.flatMap((edge): Drawn[] => {
      const points = this.route(edge);
      if (!points) return [];
      const lit = this.lit?.edges.has(edge.key) ?? false;
      const base = edge.quiet ? 0.3 : 0.75;
      const light = this.lit ? (lit ? 1 : this.dusk.line) : base;
      const shown = clamp(wave - (edge.wave ?? 0) + 0.7);
      return [{ edge, points, lit, alpha: soft * shown * light }];
    });
    return drawn.sort((a, b) => Number(a.lit) - Number(b.lit));
  }

  private drawNodes(): void {
    const all = [...this.live.values()];
    const shade = this.camera.k * (devicePixelRatio || 1);
    for (const live of all.sort(
      (a, b) => Number(b.leaving) - Number(a.leaving),
    )) {
      const { key } = live.node;
      const dimmed = this.lit !== undefined && !this.lit.nodes.has(key);
      this.nodes.node(live, {
        alpha: live.now.a * (dimmed ? this.dusk.node : 1),
        dimmed,
        picked: key === this.picked,
        hovered: key === this.hovered,
        shade,
      });
    }
  }

  private drawLabels(drawn: readonly Drawn[]): void {
    const taken = [...this.live.values()]
      .filter((live) => !live.leaving)
      .map((live) => live.now);
    for (const d of drawn.toReversed()) {
      if (!d.edge.label) continue;
      const at = this.lines.label(d.edge, d.points, d.alpha, d.lit, taken);
      if (d.edge.style === 'bend') taken.push(at);
      this.labels.set(d.edge.key, at);
    }
  }

  /** Огоньки: по волне показа или по кругу на подсвеченных линиях. */
  private drawComets(
    drawn: readonly Drawn[],
    now: number,
    wave: number,
  ): boolean {
    if (this.revealing) {
      for (const { edge, points } of drawn) {
        const at = wave - (edge.wave ?? 0) + 0.75;
        if (at > 0 && at < 1) this.lines.comet(edge, points, at, 1);
      }
      return true;
    }
    if (!this.lit || this.calm) return false;
    const at = ((now - this.litAt) / LAP) % 1;
    const { fresh } = this.lit === this.shot?.lit ? this.shot : {};
    for (const { edge, points, lit } of drawn) {
      if (lit && (fresh?.has(edge.key) ?? true)) {
        this.lines.comet(edge, points, at, 0.9);
      }
    }
    return true;
  }
}
