import { ProjectConfig } from '../gen/project-config';

/** Файл приложения не указан ни аргументом, ни в конфиге: ошибка ввода, код 2. */
export class AppFileError extends Error {}

/**
 * Файл приложения команд графа (D-123): аргумент, иначе `graph.app` из
 * `.dmg/config.json`, иначе отказ с префиксом команды. Аргумент не
 * проверяется как путь проекта — он может быть и абсолютным.
 * @see src/cli/app-file.test.ts
 */
export class AppFile {
  constructor(private readonly command: string) {}

  pick(
    argument: string | undefined,
    config: ProjectConfig | undefined,
  ): string {
    const file = argument ?? config?.graph?.app;
    if (file === undefined) {
      throw new AppFileError(
        `${this.command}: не указан файл приложения (аргумент или graph.app в ${ProjectConfig.file})`,
      );
    }
    return file;
  }
}
