import type { SceneNode } from '../../scene/scene.types';

/** Место узла в кадре: центр, размер и непрозрачность. */
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
  a: number;
}

/** Узел на холсте: откуда едет, куда и где сейчас. */
export interface Live {
  readonly node: SceneNode;
  readonly from: Frame;
  readonly to: Frame;
  readonly now: Frame;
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
