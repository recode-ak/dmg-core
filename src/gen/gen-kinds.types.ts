import type { GenProviderKind } from './gen-provider.types';

/** Виды одного поставщика; owner — имя его пакета */
export type ProvidedKinds = {
  readonly owner: string;
  /** Путь к `llms.txt` пакета от корня проекта; листа нет — undefined */
  readonly docs?: string;
  readonly kinds: readonly GenProviderKind[];
};

/** Вид поставщика с владельцем */
export type OwnedKind = {
  readonly owner: string;
  readonly docs?: string;
  readonly kind: GenProviderKind;
};
