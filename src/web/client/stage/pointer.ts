/** Что нашлось под указателем; `id` — узел графа, если он за этим стоит. */
export interface Target {
  readonly what: 'node' | 'edge' | 'band';
  readonly key: string;
  readonly id: string | undefined;
}

/** Что указатель умеет делать с холстом. */
export interface Hands {
  targetAt(x: number, y: number): Target | undefined;
  hover(key: string | undefined): void;
  grab(x: number, y: number): (dx: number, dy: number) => void;
  click(x: number, y: number): void;
  doubleClick(x: number, y: number): void;
  pan(dx: number, dy: number): void;
  zoomAt(factor: number, at: { x: number; y: number }): void;
  /** Вся сцена в кадре. */
  fit(): void;
  /** Камеру ведёт показ — стрелки листают шаги, а не холст. */
  readonly isDirected: boolean;
}

/** Сдвиг, после которого нажатие — уже не щелчок. */
const SLACK = 4;
/** Высота строки, когда колесо меряет строками, px. */
const LINE = 32;
/** Крупнее этого сдвиг бывает у колеса, мельче — у щипка. */
const NOTCH = 40;
/** Сдвиг холста одной стрелкой, px. */
const STRIDE = 70;
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [STRIDE, 0],
  ArrowRight: [-STRIDE, 0],
  ArrowUp: [0, STRIDE],
  ArrowDown: [0, -STRIDE],
};
const ZOOMS: Readonly<Record<string, number>> = {
  '+': 1.25,
  '=': 1.25,
  '-': 0.8,
};

/** Холст в фокусе: стрелки листают, «+» и «−» приближают, 0 — целиком. */
export function listenKeys(canvas: HTMLCanvasElement, hands: Hands): void {
  canvas.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || hands.isDirected) return;
    const shift = ARROWS[e.key];
    const factor = ZOOMS[e.key];
    const at = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
    if (shift) hands.pan(...shift);
    else if (factor) hands.zoomAt(factor, at);
    else if (e.key === '0') hands.fit();
    else return;
    e.preventDefault();
  });
}

/** Мышь и тачпад: наведение, щелчок, перетаскивание, колесо. */
export function listenPointer(canvas: HTMLCanvasElement, hands: Hands): void {
  let down:
    | { x: number; y: number; move: ReturnType<Hands['grab']>; moved: boolean }
    | undefined;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const { offsetX: x, offsetY: y } = e;
    down = { x, y, move: hands.grab(x, y), moved: false };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!down) {
      const target = hands.targetAt(e.offsetX, e.offsetY);
      canvas.style.cursor = target ? 'pointer' : 'grab';
      hands.hover(target?.key);
      return;
    }
    const dx = e.offsetX - down.x;
    const dy = e.offsetY - down.y;
    if (!down.moved && Math.hypot(dx, dy) < SLACK) return;
    down.moved = true;
    canvas.style.cursor = 'grabbing';
    down.move(dx, dy);
  });
  canvas.addEventListener('pointerup', (e) => {
    const still = down && !down.moved;
    down = undefined;
    canvas.style.cursor = 'grab';
    if (still) hands.click(e.offsetX, e.offsetY);
  });
  // Браузер забрал нажатие себе — `pointerup` уже не придёт.
  const drop = (): void => {
    down = undefined;
  };
  canvas.addEventListener('pointercancel', drop);
  canvas.addEventListener('lostpointercapture', drop);
  canvas.addEventListener('pointerleave', () => hands.hover(undefined));
  canvas.addEventListener('dblclick', (e) =>
    hands.doubleClick(e.offsetX, e.offsetY),
  );
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const unit = e.deltaMode === 0 ? 1 : LINE;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
      // Колесо и два пальца листают, Ctrl+колесо и щипок — приближают.
      if (!e.ctrlKey && !e.metaKey) {
        if (e.shiftKey && dx === 0) hands.pan(-dy, 0);
        else hands.pan(-dx, -dy);
        return;
      }
      const speed = Math.abs(dy) < NOTCH ? 0.01 : 0.0016;
      const at = { x: e.offsetX, y: e.offsetY };
      hands.zoomAt(Math.exp(-dy * speed), at);
    },
    { passive: false },
  );
}
