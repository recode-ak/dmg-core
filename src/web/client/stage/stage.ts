import { fitted, held, reached, zoomed } from '../../scene/camera';
import {
  type Count,
  carriedWith,
  countAt,
  countsOf,
  solidsOf,
} from '../../scene/carry';
import { away, clamp, ease, mix } from '../../scene/curves';
import type {
  Camera,
  Frame,
  Insets,
  Live,
  Placing,
} from '../../scene/live.types';
import { nameOf } from '../../scene/named';
import { route, stopsOf } from '../../scene/route';
import type {
  Band,
  Point,
  Scene,
  SceneEdge,
  SceneNode,
  Trace,
} from '../../scene/scene.types';
import { isInside, traceOf } from '../../scene/trace';
import type { Shot } from '../../tour/tour.types';
import type { Theme } from '../theme';
import { LinePainter } from './line-painter';
import { NodePainter } from './node-painter';
import { Pen } from './pen';
import { type Hands, listenKeys, listenPointer, type Target } from './pointer';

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

/** Перелёт узлов и камеры и шаг волны, мс. */
const MOVE = 620;
const WAVE = 330;
/** Перелёт камеры и узлов в показе: медленнее, чтобы зал успел проследить. */
const GLIDE = 1100;
/** Круг огонька по подсвеченной линии, мс; сколько их до покоя. */
const LAP = 1300;
const LAPS = 3;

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
  /** Насколько перетащили рамки; узел помнит своё место сам. */
  private readonly shifts = new Map<string, Point>();
  private dragged = false;
  private camera: Camera = { x: 0, y: 0, k: 1 };
  private aim: { from: Camera; to: Camera; at: number } | undefined;
  private shot: Shot | undefined;
  private shownAt = 0;
  private revealFrom = 0;
  private revealing = false;
  private lit: Trace | undefined;
  /** Чем зажжён свет: ключ или кадр показа — и когда. */
  private litBy: string | Shot | undefined;
  private litAt = 0;
  private hovered: string | undefined;
  private picked: string | undefined;
  private pointed: string | undefined;
  insets: Insets = { left: 0, top: 0, right: 0, bottom: 0 };
  private readonly labels = new Map<string, Frame>();
  private frame = 0;
  size = { w: 0, h: 0 };
  /** Точек экрана в единице CSS — та, под которую сделан холст. */
  private ratio = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly events: StageEvents,
  ) {
    this.pen = new Pen(canvas);
    this.nodes = new NodePainter(this.pen);
    this.lines = new LinePainter(this.pen);
    listenPointer(canvas, this);
    listenKeys(canvas, this);
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this.watchRatio();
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

  /** Выбранное — словами, как оно подписано на рисунке. */
  get chosen(): string | undefined {
    return this.picked && nameOf(this.scene, this.picked);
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
    this.shifts.clear();
    this.dragged = false;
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
    const { placed: scene, shot, size, insets } = this;
    const to = fitted({ scene, shot, size, insets, whole });
    if (to) this.fly(to, animate);
  }

  /** Подъезжает к узлу или рамке, если они за краем холста. */
  reveal(key: string): void {
    const at = this.live.get(key)?.to ?? this.endOf(key)?.now;
    if (!at) return;
    const { w, h } = at;
    const box = { x: at.x - w / 2, y: at.y - h / 2, w, h };
    this.fly(reached(this.aim?.to ?? this.camera, box, this), true);
  }

  zoom(factor: number): void {
    const { left, right } = this.insets;
    const x = left + (this.size.w - left - right) / 2;
    this.zoomAt(factor, { x, y: this.size.h / 2 }, true);
  }

  /** Экранные координаты узла или рамки — для снимков и проверок. */
  whereIs(key: string): { x: number; y: number } | undefined {
    const at = this.live.get(key)?.to ?? this.endOf(key)?.now;
    const { x, y, k } = this.camera;
    return at && { x: at.x * k + x, y: at.y * k + y };
  }

  // ─── Руки: что нашлось под указателем и что с ним делают ───

  targetAt(x: number, y: number): Target | undefined {
    const at = this.world(x, y);
    const node = this.nodeAt(at)?.node;
    if (node) return { what: 'node', key: node.key, id: node.id };
    const edge = this.edgeAt(at);
    if (edge?.grip) return { what: 'node', key: edge.grip, id: undefined };
    if (edge) return { what: 'edge', key: edge.key, id: undefined };
    const band = this.bandAt(at);
    return band && { what: 'band', key: band.key, id: band.id };
  }

  hover(target: string | undefined): void {
    // Рамка-предмет занимает полрисунка: свет от каждого движения мигал бы.
    const calm = this.scene.bands.some((b) => b.main && b.key === target);
    const key = calm ? undefined : target;
    if (key === this.hovered) return;
    this.hovered = key;
    this.relight();
  }

  /** Тащит узел, рамку со всем её содержимым или весь холст; отдаёт, как двигать дальше. */
  grab(x: number, y: number): (dx: number, dy: number) => void {
    const at = this.world(x, y);
    const key = this.nodeAt(at)?.node.key ?? this.bandAt(at)?.key;
    const { camera } = this;
    this.aim = undefined;
    const carried = key ? carriedWith(this.scene, key) : new Set<string>();
    if (carried.size === 0) {
      return (dx, dy) => {
        const to = { ...camera, x: camera.x + dx, y: camera.y + dy };
        this.camera = held(to, this.placed, this);
        this.wake();
      };
    }
    const starts = [...carried].map((one) => ({ one, start: this.spot(one) }));
    const counts = countsOf(this.scene, carried).flatMap((count) => {
      const at = this.live.get(count.key);
      const ends = this.endsOf(count);
      return at && ends ? [{ ...count, start: { ...at.now }, ends }] : [];
    });
    const solids = solidsOf(this.scene);
    const around = (): Frame[] =>
      solids.flatMap((one) => this.endOf(one)?.now ?? []);
    return (dx, dy) => {
      this.dragged = true;
      for (const { one, start } of starts) {
        const [sx, sy] = start;
        this.put(one, [sx + dx / camera.k, sy + dy / camera.k]);
      }
      for (const count of counts) {
        const now = this.endsOf(count);
        if (!now) continue;
        const place = countAt(count.start, count.ends, now, around());
        this.put(count.key, place);
      }
      this.wake();
    };
  }

  /** Место узла либо сдвиг рамки. */
  private spot(key: string): Point {
    const now = this.live.get(key)?.now;
    return now ? [now.x, now.y] : (this.shifts.get(key) ?? [0, 0]);
  }

  private endsOf({ from, to }: Count): [Frame, Frame] | undefined {
    const a = this.endOf(from)?.now;
    const b = this.endOf(to)?.now;
    return a && b && [{ ...a }, { ...b }];
  }

  private put(key: string, [x, y]: Point): void {
    const live = this.live.get(key);
    if (!live) {
      this.shifts.set(key, [x, y]);
      return;
    }
    // Последний в списке рисуется поверх остальных.
    this.live.delete(live.node.key);
    this.live.set(live.node.key, live);
    for (const at of [live.from, live.to, live.now]) {
      at.x = x;
      at.y = y;
    }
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
    this.fly(held({ k, x: x + dx, y: y + dy }, this.placed, this), false);
  }

  zoomAt(factor: number, at: { x: number; y: number }, animate = false): void {
    const to = zoomed(this.aim?.to ?? this.camera, factor, at);
    this.fly(held(to, this.placed, this), animate);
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

  /** Рамка под указателем: рамка-предмет — вся, прочие — за заголовок. */
  private bandAt([x, y]: Point): Band | undefined {
    return this.scene.bands
      .map((band) => this.bandNow(band))
      .find(
        (b) =>
          b.kind === 'box' &&
          x > b.x &&
          x < b.x + b.w &&
          y > b.y &&
          y < b.y + (b.main ? b.h : 30),
      );
  }

  private bandNow(band: Band): Band {
    const [dx, dy] = this.shifts.get(band.key) ?? [0, 0];
    return { ...band, x: band.x + dx, y: band.y + dy };
  }

  /** Сцена с тем, что перетащили: по ней — «целиком» и край рисунка. */
  private get placed(): Scene {
    if (!this.dragged) return this.scene;
    return {
      ...this.scene,
      bands: this.scene.bands.map((band) => this.bandNow(band)),
      nodes: this.scene.nodes.map((node) => {
        const { x, y } = this.live.get(node.key)?.to ?? node;
        return { ...node, x, y };
      }),
    };
  }

  private edgeAt([x, y]: Point): SceneEdge | undefined {
    const near = 7 / this.camera.k + 3;
    return this.scene.edges.find((edge) => {
      if (edge.style !== 'bend' && !edge.grip) return false;
      const label = this.labels.get(edge.key);
      return (
        away([x, y], this.route(edge) ?? []) < near ||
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

  /** Холст меняет размер вместе со страницей; сменилась только плотность экрана — камера на месте. */
  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const ratio = devicePixelRatio || 1;
    const same = w === this.size.w && h === this.size.h;
    if (same && ratio === this.ratio) return;
    this.ratio = ratio;
    this.canvas.width = Math.round(w * ratio);
    this.canvas.height = Math.round(h * ratio);
    this.pen.even();
    this.size = { w, h };
    if (same) this.wake();
    else this.fit(false);
  }

  /** Окно перенесли на экран другой плотности: размер в CSS тот же, наблюдатель молчит. */
  private watchRatio(): void {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
      'change',
      () => {
        this.resize();
        this.watchRatio();
      },
      { once: true },
    );
  }

  private relight(): void {
    const key = this.hovered ?? this.pointed ?? this.picked;
    const by = key ?? this.shot;
    if (by !== this.litBy) this.litAt = performance.now();
    this.litBy = by;
    this.lit = key ? traceOf(this.scene, key) : this.shot?.lit;
    this.wake();
  }

  /** Конец линии — узел или рамка: где стоит в сцене и где сейчас. */
  private endOf(key: string): Placing | undefined {
    const live = this.live.get(key);
    if (live) return live;
    const band = this.scene.bands.find((b) => b.key === key);
    if (!band) return undefined;
    const { w, h } = band;
    const { x, y } = this.bandNow(band);
    const at = { x: band.x + w / 2, y: band.y + h / 2 };
    return {
      node: { ...at, shape: 'card' },
      now: { x: x + w / 2, y: y + h / 2, w, h, a: 1 },
    };
  }

  private route(edge: SceneEdge): readonly Point[] | undefined {
    const from = this.endOf(edge.from);
    const to = this.endOf(edge.to);
    return from && to ? route(edge, from, to) : undefined;
  }

  private bridge({ edge, alpha }: Drawn): void {
    const from = this.endOf(edge.from);
    const to = this.endOf(edge.to);
    if (from && to) this.lines.bridge(stopsOf(edge, from, to), alpha);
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
      const picked = band.key === this.picked;
      const text = this.lit?.notes?.get(band.key);
      const mark = text && { text, way: this.lit?.ways?.get(band.key) };
      const light = soft * this.bandLight(band);
      this.lines.band(this.bandNow(band), light, picked, mark || undefined);
    }
    const drawn = this.drawnEdges(soft, wave);
    const isTrunk = (d: Drawn): boolean => d.edge.style === 'lane';
    const draw = (d: Drawn): void =>
      this.lines.edge(d.edge, d.points, d.alpha, d.lit);
    for (const d of drawn) if (!isTrunk(d)) draw(d);
    for (const d of drawn) if (isTrunk(d)) this.bridge(d);
    for (const d of drawn) if (isTrunk(d)) draw(d);
    // Огоньки — под карточками и подписями: поверх текста не бежит ничего.
    const running = this.drawComets(drawn, now, wave);
    this.drawNodes();
    this.drawLabels(drawn);
    if (moved < 1 || flying || running) this.wake();
  }

  get isDirected(): boolean {
    return this.shot !== undefined;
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
    const { ratio } = this;
    const { x, y, k } = this.camera;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = theme.paper;
    ctx.fillRect(0, 0, this.size.w, this.size.h);
    this.lines.dots(this.camera, this.size);
    ctx.setTransform(ratio * k, 0, 0, ratio * k, ratio * x, ratio * y);
  }

  private bandLight(band: Scene['bands'][number]): number {
    const { lit } = this;
    if (!lit || lit.nodes.has(band.key)) return 1;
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
    const shade = this.camera.k * this.ratio;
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
        way: this.lit?.ways?.get(key),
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

  /** Огоньки: по волне показа или несколько кругов по подсвеченным линиям; `false` — стоят. */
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
    const laps = (now - this.litAt) / LAP;
    if (laps >= LAPS) return false;
    const { fresh } = this.lit === this.shot?.lit ? this.shot : {};
    const running = drawn.filter(
      ({ edge, lit }) => lit && (fresh?.has(edge.key) ?? true),
    );
    for (const { edge, points } of running) {
      this.lines.comet(edge, points, Math.max(0, laps) % 1, 0.9);
    }
    return running.length > 0;
  }
}
