import type { WebGraph } from '../graph/web-graph';
import { cascadeTour } from './cascade-tour';
import {
  changesTour,
  messagesTour,
  rightsTour,
  scheduleTour,
} from './lens-tours';
import { overviewTour } from './overview-tour';
import { pathTour } from './path-tour';
import type { Tour } from './tour.types';

const TOURS: Readonly<
  Record<string, (g: WebGraph, subject: string) => Tour | undefined>
> = {
  map: overviewTour,
  path: pathTour,
  cascade: cascadeTour,
  changes: changesTour,
  messages: messagesTour,
  rights: rightsTour,
  schedule: scheduleTour,
};

/** Есть ли у взгляда свой рассказ; нет — и кнопки «Показать» нет. */
export function hasTour(lens: string): boolean {
  return Object.hasOwn(TOURS, lens);
}

/** Рассказ о том, что открыто; рассказать нечего — обзор приложения. */
export function tourOf(g: WebGraph, lens: string, subject: string): Tour {
  return TOURS[lens]?.(g, subject) ?? overviewTour(g);
}
