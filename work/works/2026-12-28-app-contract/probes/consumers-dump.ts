// bun work/works/2026-12-28-app-contract/probes/consumers-dump.ts <каталог распакованного тега> <polis|open-users> > <тег>.json
// Договор внешних модулей тега: операции, схемы входа и выхода, отказы, события — как JSON Schema.
// Каталог тега — `git archive <тег> | tar -x`, рядом node_modules со ссылками на пакеты (consumers-links.sh).
import { toJsonSchema } from 'dmg-core';

const [root, kind] = process.argv.slice(2) as [string, string];
const files =
  kind === 'polis'
    ? ['polis', 'projects', 'labor', 'history', 'apps'].map(
        (m) => `${root}/connect/src/${m}.ts`,
      )
    : [`${root}/src/index.ts`];

const json = (schema: never) => {
  try {
    return toJsonSchema(schema);
  } catch (error) {
    return { unconvertible: String(error) };
  }
};
const modules: Record<string, unknown> = {};
for (const file of files) {
  if (!(await Bun.file(file).exists())) continue;
  const all = await import(file);
  for (const value of Object.values(all) as any[]) {
    if (!value?.useCases || !value.external) continue;
    modules[value.name] = {
      ops: Object.fromEntries(
        value.useCases.map((uc: any) => [
          uc.name,
          {
            type: uc.type,
            callers: uc.callers,
            visible: uc.visible ?? false,
            input: json(uc.input as never),
            output: json(uc.output as never),
            errors: Object.fromEntries(
              uc.errors.map((e: any) => [
                e.code,
                e.payload ? json(e.payload as never) : null,
              ]),
            ),
          },
        ]),
      ),
      events: Object.keys(value.events ?? {}),
    };
  }
}
console.log(JSON.stringify(modules));
