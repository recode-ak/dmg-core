import type { Scene } from '../scene/scene.types';
import type { Trace } from '../scene/trace';

/** Кадр показа: что на свету, по каким линиям бегут огоньки и куда смотрит камера. */
export interface Shot {
  /** Нет — видно всё. */
  readonly lit?: Trace;
  /** Линии, о которых говорит этот шаг. */
  readonly fresh?: ReadonlySet<string>;
  /** Ключи узлов и рамок в кадре; нет — сцена целиком. */
  readonly frame?: ReadonlySet<string>;
}

/** Шаг рассказа: взгляд, предмет, кадр и одна-две фразы. */
export interface TourStep {
  readonly lens: string;
  readonly subject: string;
  readonly title: string;
  readonly text: string;
  /** Кадр выбирается из готовой сцены; нет — сцена целиком. */
  shoot?(scene: Scene): Shot;
}

export interface TourLink {
  readonly lens: string;
  readonly subject: string;
  readonly text: string;
}

export interface Tour {
  readonly title: string;
  readonly steps: readonly TourStep[];
  /** Что показать дальше, когда шаги кончились. */
  readonly next?: TourLink;
}
