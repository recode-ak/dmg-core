import { search } from '../graph/search';
import type { WebGraph } from '../graph/web-graph';
import type { WebNode } from '../graph/web-graph.types';
import type { Lens } from './lens.types';

/** Место на странице, которого нет среди узлов графа: взгляд либо роль в нём. */
export interface Place {
  readonly lens: Lens;
  /** Что выделить во взгляде; нет — открыть его целиком. */
  readonly key?: string;
  readonly label: string;
  readonly note: string;
}

/** «Модератор» ведёт в «Кому что можно», «ночь» — в «По расписанию»; взгляды — после ролей. */
export function findPlaces(
  g: WebGraph,
  lenses: readonly Lens[],
  query: string,
): Place[] {
  const marks = lenses.flatMap((lens) =>
    (lens.marks?.(g) ?? []).map(
      ({ key, label }): Place => ({ lens, key, label, note: lens.tab }),
    ),
  );
  const views = lenses.map(
    (lens): Place => ({ lens, label: lens.tab, note: lens.question }),
  );
  return [
    ...pick(marks, query),
    ...pick(views, query, ({ lens }) => `${lens.question} ${lens.words ?? ''}`),
  ];
}

/** Тот же поиск, что по узлам: место становится узлом со своим номером. */
function pick(
  places: readonly Place[],
  query: string,
  extra: (place: Place) => string = () => '',
): Place[] {
  const known = new Map(
    places.map((place, i): [WebNode, Place] => [
      { id: `${i}`, kind: '', label: place.label, description: '', props: {} },
      place,
    ]),
  );
  const at = (node: WebNode): Place[] => {
    const place = known.get(node);
    return place ? [place] : [];
  };
  return search([...known.keys()], query, (node) =>
    at(node).map(extra).join(' '),
  ).flatMap(at);
}
