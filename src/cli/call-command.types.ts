import type { Caller } from '../kernel/caller/caller';
import type { Result } from '../kernel/result/result';
import type { Trace } from '../kernel/trace/trace';

/**
 * Приложение для `dmg-core call` — то, что возвращает фабрика `call.app`:
 * клиент `api` (вызов UC по имени), резолвер вызывающего `callers` и
 * необязательный `start` (подписка реакций, возвращает остановку). Форма —
 * как у корня сборки каркаса `init` и учебного `App`.
 * @see docs/guides/call.md
 */
export type CallApp = {
  readonly api: {
    dispatchByName(
      module: string,
      command: { readonly uc: string; readonly input: unknown },
      caller: Caller,
      trace: Trace,
    ): Promise<Result<unknown, unknown>>;
  };
  readonly callers: {
    resolve(
      user: string | undefined,
      trace: Trace,
    ): Promise<Result<Caller, unknown>>;
  };
  /** Старт приложения (реакции); возвращённую остановку вызов ждёт. */
  start?(): () => void | Promise<void>;
};

/** Фабрика `export default` файла `call.app`: каталог данных → приложение */
export type CallAppFactory = (dataDir: string) => CallApp | Promise<CallApp>;
