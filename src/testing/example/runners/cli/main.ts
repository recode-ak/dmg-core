#!/usr/bin/env bun
/**
 * Точка входа CLI учебного приложения (D-50): окружение → `App`,
 * реакции, одна команда, код выхода; `process` — только здесь (ARC-09).
 *
 *   EXAMPLE_USERS=<uuid> bun src/testing/example/runners/cli/main.ts \
 *     create-task --title Хлеб --user <uuid>
 * @see docs/guides/app.md
 */

import { App } from '../assembly/app';
import type { AppEnv } from '../assembly/app.types';
import { EXIT_CONFIG, RunnerCli } from './runner-cli';
import { RunnerEnv } from './runner-env';

// Ошибка окружения — ошибка конфигурации запуска: сообщение без стека и
// `EXIT_CONFIG`. Прочие исключения не ловятся — это сбой, нужен стек.
let env: AppEnv | undefined;
try {
  env = new RunnerEnv(process.env).toAppEnv();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = EXIT_CONFIG;
}

if (env !== undefined) {
  const app = new App(env);
  const stop = app.start();
  try {
    process.exitCode = await new RunnerCli(app).run(process.argv.slice(2), {
      out: (line) => console.log(line),
      err: (line) => console.error(line),
    });
  } finally {
    await stop();
  }
}
