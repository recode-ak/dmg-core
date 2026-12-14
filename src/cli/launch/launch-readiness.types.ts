import type { Violation } from '../../arch/violation';
import type { MarkdownDoc } from '../docs/markdown-doc';
import type { LaunchCatalog } from './launch-catalog';
import type { LaunchProject } from './launch-plan.types';

/** По чему сверяется готовность продукта к первой работе */
export type LaunchReadinessInput = {
  readonly catalog: LaunchCatalog;
  readonly project: LaunchProject;
  /** Документы дерева проекта от входа */
  readonly docs: readonly MarkdownDoc[];
  /** Нарушения проверки документов */
  readonly violations: readonly Violation[];
  /** Шаги листа запуска по порядку; шаг сверх списка — после них, в порядке каталога */
  readonly steps: readonly string[];
};

/**
 * Отчёт готовности: строки трёх групп вывода в порядке шагов. Готов — когда
 * «не хватает» пуста; «позже» и «по-своему» готовности не мешают.
 */
export type LaunchReadinessResult = {
  /** «Не хватает»: `шаг «<шаг>» — <путь> — <что сделать>; <чем грозит>`; сверх листов — без шага */
  readonly missing: readonly string[];
  /** «Позже»: `шаг «<шаг>» — <путь> — <текст пометки>` */
  readonly later: readonly string[];
  /** «По-своему»: `<имя листа> — <путь>`; якорь планов — одной строкой */
  readonly own: readonly string[];
};
