// dmg-core/gen — конфиг и раскладка проекта (один источник путей для `gen` и
// `arch:check`) и контракты пакета-поставщика: вид `gen` (план файлов, ошибка
// ввода) и листы каркаса контура `launch`.

export { GenError } from './gen-error';
export type {
  GenContext,
  GenProvider,
  GenProviderKind,
} from './gen-provider.types';
export type {
  LaunchLink,
  LaunchMention,
  LaunchPart,
  LaunchProvider,
  LaunchSheet,
} from './launch-provider.types';
export { GenLayout, type GenLayoutSettings } from './layout';
export type { LayerPackage, ModulePackage } from './layout.types';
export type {
  GenPlan,
  PlannedDependency,
  PlannedEdit,
  PlannedFile,
} from './plan';
export { ProjectConfig, ProjectConfigError } from './project-config';
export type {
  DocsExempt,
  DocsLimits,
  DocsSection,
  LayerPlace,
} from './project-config.types';
