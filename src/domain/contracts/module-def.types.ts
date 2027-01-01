import type { DefSpec, DefTexts } from '#core/kernel/def/def';
import type { AnyAggregateDef } from '../aggregate/aggregate-def';
import type { AnyEventReactionDef } from './event-reaction-def.types';
import type { AnyJobDef } from './job-def.types';
import type { ModuleDef } from './module-def';
import type { AnyUseCaseDef } from './use-case-def.types';

export type ModuleSpec = DefSpec & {
  /**
   * Модуль реализован вне приложения (D-37): legacy-код или другой сервис;
   * здесь только его контракт — агрегаты с событиями и Def UC без
   * реализации (цели `calls` других модулей). События публикует внешняя
   * сторона; ER и Job не объявляются.
   */
  readonly external?: boolean;
  /**
   * Имя пакета, который поставляет модуль вместе с реализацией (D-37 — другое:
   * там реализация вне приложения): файлов модуля в проекте нет.
   */
  readonly suppliedBy?: string;
  /**
   * Имя приложения (`AppDef.name`), где живёт внешний модуль; только вместе с
   * `external`. По нему карта сервера находит хозяина (D-194).
   */
  readonly ownerApp?: string;
  /** Модули, от которых этот зависит (ARC: DAG, проверяет `arch:check`). */
  readonly dependsOn: readonly AnyModuleDef[];
  readonly aggregates: readonly AnyAggregateDef[];
  readonly useCases: readonly AnyUseCaseDef[];
  readonly reactions: readonly AnyEventReactionDef[];
  readonly jobs: readonly AnyJobDef[];
};

/** Любой Def модуля — структурный тип публичных членов (как `AnyUseCaseDef`). */
export type AnyModuleDef = { readonly [K in keyof ModuleDef]: ModuleDef[K] };

/** Сериализуемая форма модуля. */
export type NormalizedModule = DefTexts & {
  readonly dmg: 'module';
  readonly visible: boolean;
  /** Реализован вне приложения — только контракт (D-37). */
  readonly external: boolean;
  /** Пакет-поставщик; нет ключа — свой модуль. */
  readonly suppliedBy?: string;
  /** Приложение-хозяин внешнего модуля; нет ключа — не названо. */
  readonly ownerApp?: string;
  readonly dependsOn: readonly string[];
  readonly aggregates: readonly string[];
  readonly useCases: readonly string[];
  readonly reactions: readonly string[];
  readonly jobs: readonly string[];
};
