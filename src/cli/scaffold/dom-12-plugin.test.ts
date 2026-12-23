import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Плагин DOM-12 настоящим biome: что красное и что советует сообщение (К8).

const ROOT = resolve(import.meta.dir, '../../..');
const BIOME = join(ROOT, 'node_modules/.bin/biome');

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'dom-12-'));
  writeFileSync(
    join(dir, 'biome.json'),
    JSON.stringify({
      linter: { rules: { recommended: false } },
      plugins: [join(ROOT, 'biome-plugins/dom-12-no-iso-dates.grit')],
    }),
  );
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Вывод линтера по выражению-схеме. */
function lint(expression: string): { code: number; text: string } {
  writeFileSync(
    join(dir, 'a.ts'),
    `import { F } from 'dmg-core';\nimport * as v from 'valibot';\nexport const A = v.object({ f: ${expression} });\nexport { F };\n`,
  );
  const run = Bun.spawnSync([BIOME, 'lint', 'a.ts'], { cwd: dir });
  return {
    code: run.exitCode,
    text: `${run.stdout}${run.stderr}`,
  };
}

describe('DOM-12', () => {
  it.each(['v.isoDate()', "v.isoDate('день')"])(
    '%s — красный, называет F.day и чем он строже',
    (action) => {
      const res = lint(`v.pipe(v.string(), ${action})`);

      expect(res.code).not.toBe(0);
      expect(res.text).toContain(
        'DOM-12: день без времени — F.day, момент — F.timestamp; v.isoDate пропускает 30 февраля',
      );
    },
  );

  it.each(['v.isoTimestamp()', 'v.isoDateTime()', 'v.isoTime()'])(
    '%s — красный, называет обе замены',
    (action) => {
      const res = lint(`v.pipe(v.string(), ${action})`);

      expect(res.code).not.toBe(0);
      expect(res.text).toContain(
        'DOM-12: даты — F.timestamp / Timestamp, день без времени — F.day',
      );
    },
  );

  it('F.day — чисто', () => {
    expect(lint("F.day('Срок')")).toMatchObject({ code: 0 });
  });
});
