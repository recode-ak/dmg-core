/** Имя команды запроса к графу — первое слово командной строки. */
export type QueryName = 'show' | 'who-calls' | 'impact';

/** Разобранные аргументы запроса: `file` нет — берётся `graph.app`. */
export type QueryArgs = {
  readonly id: string;
  readonly file?: string;
  readonly json: boolean;
};
