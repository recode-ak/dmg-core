import type { GraphDocsPlace } from '../docs/graph-docs.types';

/** Слот вида домена: место и суффикс файла. */
export type DomainSlot = {
  readonly place: GraphDocsPlace;
  readonly suffix: string;
};
