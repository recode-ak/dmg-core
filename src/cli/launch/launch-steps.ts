import type { LaunchPart } from '../../gen/launch-provider.types';

/** Шаг процесса, на котором заполняются листы ядра, и его часть проверки */
export type LaunchStep = {
  readonly name: string;
  readonly part: LaunchPart;
};

/**
 * Шаги ядра по процессам: «Запуск проекта» (`docs/product/processes/launch.md`)
 * — часть `project`, «Описание продукта» — `product`. Порядок — порядок
 * строк отчёта готовности: сначала часть проекта, затем продукта.
 * @see docs/reference/launch-check.md
 */
export const LAUNCH_STEPS: readonly LaunchStep[] = [
  { name: 'Каркас', part: 'project' },
  { name: 'Стек и команды', part: 'project' },
  { name: 'Очереди и планы', part: 'project' },
  { name: 'Файл инструкций', part: 'project' },
  { name: 'Продукт', part: 'product' },
  { name: 'Цели', part: 'product' },
  { name: 'Ценности', part: 'product' },
  { name: 'Персона product', part: 'product' },
  { name: 'Персоны', part: 'product' },
  { name: 'С чего начнём', part: 'product' },
];

/** Части проверки в порядке отчёта */
export const LAUNCH_PARTS: readonly LaunchPart[] = ['project', 'product'];

/** Часть шага ядра по имени; шаг не из ядра — undefined */
export function coreStepPart(step: string): LaunchPart | undefined {
  return LAUNCH_STEPS.find(({ name }) => name === step)?.part;
}
