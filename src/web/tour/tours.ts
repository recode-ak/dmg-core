import type { WebGraph } from '../graph/web-graph';
import { cascadeTour } from './cascade-tour';
import { overviewTour } from './overview-tour';
import { pathTour } from './path-tour';
import type { Tour } from './tour.types';

/** Рассказ о том, что открыто; своего рассказа у взгляда нет — обзор приложения. */
export function tourOf(g: WebGraph, lens: string, subject: string): Tour {
  const own =
    lens === 'path'
      ? pathTour(g, subject)
      : lens === 'cascade'
        ? cascadeTour(g, subject)
        : undefined;
  return own ?? overviewTour(g);
}
