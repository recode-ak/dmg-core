import { describe, expect, test } from 'bun:test';
import { ProjectConfig } from '../gen/project-config';
import { AppFile, AppFileError } from './app-file';

const withApp = ProjectConfig.parse({ graph: { app: 'scripts/app.graph.ts' } });
const withoutGraph = ProjectConfig.parse({});

const refusal = (
  command: string,
  argument: string | undefined,
  config: ProjectConfig | undefined,
): string => {
  try {
    new AppFile(command).pick(argument, config);
  } catch (error) {
    expect(error).toBeInstanceOf(AppFileError);
    if (error instanceof Error) return error.message;
  }
  throw new Error('ожидался отказ');
};

describe('AppFile.pick', () => {
  test('аргумент побеждает graph.app и не проверяется как путь проекта', () => {
    expect(new AppFile('show').pick('other.ts', withApp)).toBe('other.ts');
    expect(new AppFile('show').pick('/abs/other.ts', undefined)).toBe(
      '/abs/other.ts',
    );
  });

  test('без аргумента — graph.app из конфига', () => {
    expect(new AppFile('graph').pick(undefined, withApp)).toBe(
      'scripts/app.graph.ts',
    );
  });

  test.each([
    ['конфига нет', undefined],
    ['в конфиге нет секции graph', withoutGraph],
  ])(
    '%s: отказ с префиксом команды и подсказкой graph.app',
    (_name, config) => {
      for (const command of ['show', 'graph', 'docs gen']) {
        expect(refusal(command, undefined, config)).toBe(
          `${command}: не указан файл приложения (аргумент или graph.app в .dmg/config.json)`,
        );
      }
    },
  );
});
