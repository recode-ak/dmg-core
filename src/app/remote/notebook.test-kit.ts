/**
 * Учебный модуль внешнего приложения для тестов `remote/`: внутренний Def с
 * реализациями (`NotebookModuleDef`) и договор (`NotebookRemoteDef`) из тех же
 * частей.
 */
import * as v from 'valibot';
import {
  AggregateDef,
  allowAll,
  BaseEntityFields,
  ErrorDef,
  F,
  ModuleDef,
  UseCaseDef,
} from '#core/index';
import type { Caller, Identified } from '#core/kernel/caller/caller';
import { ok } from '#core/kernel/result/result';
import type { Trace } from '#core/kernel/trace/trace';
import type { ModuleDeps } from '../context';
import { ModuleFromDef, type ModuleMap } from '../module/module-from-def';
import {
  type ParsedInputOf,
  UseCaseFromDef,
} from '../use-case/use-case-from-def';

export const NoteErrors = ErrorDef.define('NOTE', {
  NOT_FOUND: {
    kind: 'not_found',
    label: 'Нет заметки',
    description: 'Заметки нет.',
  },
});

export const NoteArDef = AggregateDef.define({
  name: 'note',
  label: 'Заметка',
  description: 'Заметка.',
  state: v.object(BaseEntityFields),
  events: {},
  errors: NoteErrors,
});

/** Что увидел сервис: кто вызвал, след и номер вызова в его процессе. */
export const Seen = v.object({
  text: F.string('Текст'),
  caller: v.pipe(v.unknown(), v.description('Кто вызывал')),
  trace: v.pipe(v.unknown(), v.description('След')),
  calls: F.int('Номер вызова'),
});

const base = {
  aggregate: NoteArDef,
  policy: allowAll,
  input: v.object({ text: F.string('Текст') }),
  output: Seen,
  errors: [NoteErrors.NOT_FOUND],
} as const;

export const ReadNoteUcDef = UseCaseDef.define({
  ...base,
  name: 'readNote',
  label: 'Прочитать',
  description: 'Чтение заметки.',
  type: 'query',
  callers: ['guest', 'user', 'system'],
});

export const WriteNoteUcDef = UseCaseDef.define({
  ...base,
  name: 'writeNote',
  label: 'Записать',
  description: 'Запись заметки.',
  type: 'command',
  callers: ['user', 'system'],
});

const parts = {
  name: 'notebook',
  label: 'Блокнот',
  description: 'Модуль другого приложения.',
  dependsOn: [],
  aggregates: [NoteArDef],
  useCases: [ReadNoteUcDef, WriteNoteUcDef],
  reactions: [],
  jobs: [],
} as const;

export const NotebookModuleDef = ModuleDef.define(parts);
export const NotebookRemoteDef = ModuleDef.define({
  ...parts,
  external: true,
});

let calls = 0;

/** Ответ обеих операций: `none` — отказ, `slow` — 400 мс. */
async function answer(text: string, caller: Caller, trace: Trace) {
  calls += 1;
  const call = calls;
  if (text === 'none') return NoteErrors.NOT_FOUND.err();
  if (text === 'slow') await Bun.sleep(400);
  return ok({
    text,
    caller: caller.toJSON(),
    trace: trace.toJSON(),
    calls: call,
  });
}

class ReadNoteUc extends UseCaseFromDef<
  typeof ReadNoteUcDef,
  ModuleDeps,
  undefined,
  Identified
> {
  constructor(deps: ModuleDeps, module: typeof NotebookModuleDef) {
    super(ReadNoteUcDef, deps, module);
  }

  protected async load() {
    return ok(undefined);
  }

  protected execute(
    { text }: ParsedInputOf<typeof ReadNoteUcDef>,
    _loaded: undefined,
    _uow: unknown,
    caller: Caller,
    trace: Trace,
  ) {
    return answer(text, caller, trace);
  }
}

class WriteNoteUc extends UseCaseFromDef<
  typeof WriteNoteUcDef,
  ModuleDeps,
  undefined,
  Identified
> {
  constructor(deps: ModuleDeps, module: typeof NotebookModuleDef) {
    super(WriteNoteUcDef, deps, module);
  }

  protected async load() {
    return ok(undefined);
  }

  protected execute(
    { text }: ParsedInputOf<typeof WriteNoteUcDef>,
    _loaded: undefined,
    _uow: unknown,
    caller: Caller,
    trace: Trace,
  ) {
    return answer(text, caller, trace);
  }
}

const map = {
  useCases: { readNote: ReadNoteUc, writeNote: WriteNoteUc },
  reactions: {},
  jobs: {},
} satisfies ModuleMap<typeof NotebookModuleDef, ModuleDeps, Identified>;

export function createNotebookModule(deps: ModuleDeps) {
  return new ModuleFromDef<typeof NotebookModuleDef, ModuleDeps, Identified>(
    NotebookModuleDef,
    map,
    deps,
  );
}
