/** Вход графа для ARC-16 (D-108, D-140): его замыкание импортов не доходит до реализаций. */
export type UnitPlaces = {
  /**
   * Абсолютный путь файла входа графа внутри `project`; нет — `graph.app`
   * из `.dmg/config.json` в `project` (тот же файл, что у `dmg-core graph`).
   */
  readonly graphEntry?: string;
};
