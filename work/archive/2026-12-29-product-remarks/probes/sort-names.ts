// Запуск из корня пакета: bun work/works/2026-12-29-product-remarks/probes/sort-names.ts
// Сверяет `sortNames` с порядком, который ставит `biome check --write`, на случайных именах.
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sortNames } from '../../../../src/gen/import-order';

const BIOME = resolve('node_modules/.bin/biome');
const HEADS = ['a', 'A', 'b', 'B', 'z', '_', '$'];
const PARTS = [...HEADS, '0', '1', '2', '9', '00', '01', '10'];
const FIXED =
  'createCustomerModule CustomerDeps CustomerJsonRepo createCourseModule CourseDeps a1 a01 a001 a2 a10 a1a a10a a0 a00 a_ a$ aa aB ab ABc Ab'.split(
    ' ',
  );

/** Мулберри: прогон повторяется по зерну. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dir = join(tmpdir(), `sort-names-${process.pid}`);
await Bun.write(join(dir, 'biome.json'), '{}');
let wrong = 0;
let total = 0;
for (let seed = 1; seed <= 20; seed++) {
  const next = random(seed);
  const pick = (list: string[]) => list[Math.floor(next() * list.length)] ?? '';
  const names = new Set(seed === 1 ? FIXED : []);
  while (names.size < 200) {
    let name = pick(HEADS);
    for (let n = Math.floor(next() * 5); n > 0; n--) name += pick(PARTS);
    names.add(name);
  }
  await Bun.write(
    join(dir, 'n.ts'),
    `export { ${[...names].join(', ')} } from './m';\n`,
  );
  Bun.spawnSync([BIOME, 'check', '--write', 'n.ts'], {
    cwd: dir,
    stdin: 'ignore',
  });
  const text = await Bun.file(join(dir, 'n.ts')).text();
  const biome = (/\{([^}]*)\}/s.exec(text)?.[1] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const ours = sortNames([...names]);
  const at = ours.findIndex((name, i) => name !== biome[i]);
  total += names.size;
  if (at !== -1 || biome.length !== ours.length) {
    wrong++;
    console.log(
      `зерно ${seed}: с места ${at} наше «${ours.slice(at, at + 3).join(' ')}», biome «${biome.slice(at, at + 3).join(' ')}»`,
    );
  }
}
await rm(dir, { recursive: true, force: true });
console.log(`наборов 20, имён ${total}, расхождений ${wrong}`);
process.exit(wrong === 0 ? 0 : 1);
