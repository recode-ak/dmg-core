import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { ArchChecker } from '../arch/arch-checker';
import { Monorepo } from '../arch/monorepo.fixture';
import { AppDef } from '../domain/contracts/app-def';
import { UsersModuleDef } from '../testing/example/index';
import { AgentModuleDef } from './agent.module';

// Продукт раскладки `monorepo`: свой модуль `users` — файлами в домене и
// реализации, модуль `agent` — из пакета.
let repo: Monorepo;

beforeEach(() => {
  repo = Monorepo.create();
  repo
    .root({
      workspaces: ['platform/*', 'backend/*'],
      devDependencies: ['@t/domain'],
    })
    .unit('platform/domain', {
      name: '@t/domain',
      exports: { '.': './src/index.ts' },
    })
    .unit('backend/users', { name: '@t/be-users' })
    .write('platform/domain/src/index.ts')
    .write('scripts/app.graph.ts');
  for (const side of ['platform/domain/src/users', 'backend/users/src']) {
    for (const file of [
      'users.module.ts',
      'user/uc/get-user.uc.ts',
      'user/uc/remove-user.uc.ts',
    ]) {
      repo.write(`${side}/${file}`);
    }
  }
});

afterEach(() => {
  repo.dispose();
});

const report = (): string[] =>
  ArchChecker.of({
    def: AppDef.define({
      name: 'shop',
      label: 'Приложение',
      description: 'Продукт с агентом.',
      modules: [UsersModuleDef, AgentModuleDef],
    }),
    project: repo.proj,
    layout: {
      kernel: join(repo.proj, 'platform/kernel/src'),
      domain: join(repo.proj, 'platform/domain/src/{m}'),
      backend: join(repo.proj, 'backend/{m}/src'),
      assembly: join(repo.proj, 'runners/assembly/src'),
    },
    runners: [],
    graphEntry: join(repo.proj, 'scripts/app.graph.ts'),
  }).report();

describe('модуль из пакета в продукте monorepo', () => {
  it('файлов agent в проекте нет — чисто', () => {
    expect(report()).toEqual([]);
  });

  it('операция в backend/agent — ARC-06', () => {
    repo
      .unit('backend/agent', { name: '@t/be-agent' })
      .write('backend/agent/src/talk/uc/ask.uc.ts');
    expect(report()).toEqual([
      `ARC-06: модуль agent: поставляет пакет dmg-core, а в проекте есть ${join(repo.proj, 'backend/agent/src/talk/uc/ask.uc.ts')}`,
    ]);
  });
});
