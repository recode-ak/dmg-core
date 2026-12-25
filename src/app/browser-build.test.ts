import { expect, test } from 'bun:test';

// Общие входы собираются в браузер: всё, что тянет `bun:sqlite`, живёт
// отдельным входом `dmg-core/app/sqlite`.
test.each(['../index.ts', './index.ts'])(
  '%s собирается для браузера',
  async (entry) => {
    const result = await Bun.build({
      entrypoints: [`${import.meta.dir}/${entry}`],
      target: 'browser',
    });
    expect(result.success).toBe(true);
  },
);
