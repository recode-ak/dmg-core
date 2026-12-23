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
}

/** Сдвиг, после которого нажатие — уже не щелчок. */
const SLACK = 4;

/** Мышь и тачпад: наведение, щелчок, перетаскивание, приближение. */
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
      // Тачпад двумя пальцами двигает, колесо и щипок — приближают.
      const pan =
        !e.ctrlKey &&
        (e.deltaX !== 0 || Math.abs(e.deltaY) < 40) &&
        e.deltaMode === 0;
      if (pan) hands.pan(-e.deltaX, -e.deltaY);
      else {
        const speed = e.ctrlKey ? 0.01 : 0.0014;
        const at = { x: e.offsetX, y: e.offsetY };
        hands.zoomAt(Math.exp(-e.deltaY * speed), at);
      }
    },
    { passive: false },
  );
}
