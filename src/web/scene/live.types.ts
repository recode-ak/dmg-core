import type { SceneNode } from './scene.types';

/** Место узла в кадре: центр, размер и непрозрачность. */
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
  a: number;
}

/** Конец линии: где он стоит в сцене и где сейчас. */
export interface Placing {
  readonly node: Pick<SceneNode, 'x' | 'y' | 'shape'>;
  readonly now: Frame;
}

/** Узел на холсте: откуда едет, куда и где сейчас. */
export interface Live extends Placing {
  readonly node: SceneNode;
  readonly from: Frame;
  readonly to: Frame;
  readonly leaving: boolean;
  /** Был в прошлой сцене: перелетает на виду, волны его не ждёт. */
  kept: boolean;
}

export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

/** Поля холста, занятые вопросом, легендой и подписью показа. */
export interface Insets {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
