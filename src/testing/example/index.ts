// Стабильный вход dmg-core/testing/example (D-101): учебное приложение,
// его Def и публичные контракты модулей todo и users (D-45). Глубокие пути
// `dmg-core/testing/example/*` работают, но стабильными не считаются.

export { ExampleAppDef } from './platform/domain/example.app';
export * from './platform/domain/todo/contract';
export * from './platform/domain/users/contract';
// Внутри примера имена по роли (naming.md, «Принцип»: код процесса один в
// своём каталоге), а снаружи пример встречается с App потребителя — на входе
// имя с приложением (D-101).
export type { AppUser as ExampleUser } from './platform/kernel/app-user';
export { App as ExampleApp } from './runners/assembly/app';
export type {
  AppEnv as ExampleAppEnv,
  AppPorts as ExampleAppPorts,
} from './runners/assembly/app.types';
