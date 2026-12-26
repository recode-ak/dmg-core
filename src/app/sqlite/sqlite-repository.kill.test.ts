import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useTempDir } from '#core/testing/temp-dir';
import { DocAr, DocRepo, docStore, U } from './sqlite-repository.test-kit';
import { rows } from './sqlite-store.test-kit';

const WRITER = join(import.meta.dir, 'sqlite-repository.kill.test-kit.ts');
const [A, B, C] = U;
/** 300 КБ в UTF-8, как и новый текст писателя. */
const OLD = 'а'.repeat(150_000);
const NEW = 'б'.repeat(150_000);

describe('SqliteRepository — убитый процесс', () => {
  const dir = useTempDir('sqlite-repository-kill-');

  test.each([
    ['после BEGIN', 'begin', OLD, false],
    ['после первой записи', 'first', OLD, true],
    ['после второй записи', 'second', OLD, true],
    ['после событий', 'events', OLD, true],
    ['после COMMIT, до Outbox', 'commit', NEW, true],
  ] as const)(
    'убит %s: всё или ничего, следующая фиксация проходит',
    async (_, step, expected, touched) => {
      const path = dir().file('shop.db');
      const seeded = new DocRepo(docStore(path));
      await seeded.store.commit(
        [
          seeded.writeOf(DocAr.create(A, OLD)),
          seeded.writeOf(DocAr.create(B, OLD)),
        ],
        [],
      );
      const before = readFileSync(path);

      const writer = Bun.spawn([process.execPath, WRITER, path, step], {
        stderr: 'inherit',
        timeout: 20_000,
      });
      await writer.exited;
      expect(writer.signalCode).toBe('SIGKILL');
      // Без тронутого файла откат не проверен.
      expect(!readFileSync(path).equals(before)).toBe(touched);

      const repo = new DocRepo(docStore(path));
      const texts = [
        (await repo.findById(A))?.text,
        (await repo.findById(B))?.text,
      ];
      expect(texts.map((t) => t === expected)).toEqual([true, true]);
      const events = rows<{ n: number }>(
        path,
        'SELECT count(*) AS n FROM dmg_event',
      );
      expect(events[0]?.n).toBe(expected === NEW ? 2 : 0);
      await repo.store.commit([repo.writeOf(DocAr.create(C, 'три'))], []);
      expect((await repo.findById(C))?.text).toBe('три');
    },
  );
});
