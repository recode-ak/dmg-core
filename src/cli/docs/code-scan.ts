import { PROCESSES_DIR } from '../../domain/process/processes-dir';
import { CodeLookup } from '../../graph/docs/code-lookup';
import { CodePaths } from '../../graph/docs/code-paths';
import type { CodeLayout } from '../../graph/docs/code-paths.types';
import { DirScan } from '../dir-scan';

/**
 * Чтение файлов кода проекта для `docs gen`: файлы `.ts` на любой глубине под
 * каталогами domain, backend и слоёв всех модулей и прямо в `processes/` корня
 * слоя домена; каталоги `node_modules`
 * пропускаются, нет каталога — пусто. Индекс строит `CodePaths.of`.
 * @see src/cli/docs/code-scan.test.ts
 */
export class CodeScan {
  constructor(private readonly root: string) {}

  async read(layout: CodeLayout): Promise<CodePaths> {
    const any = CodeLookup.ANY_MODULE;
    const dirs = [
      layout.domainDir(any),
      layout.backendDir(any),
      ...layout.layerNames().map((layer) => layout.layerDir(layer, any)),
    ];
    const scan = new DirScan(this.root);
    const found: string[] = [];
    for (const dir of new Set(dirs.map((d) => CodeLookup.normalize(d)))) {
      // Bun.Glob не принимает шаблон в cwd: каталог до первого `*` — корень обхода.
      const segments = dir === '' ? [] : dir.split('/');
      const wild = segments.findIndex((s) => s.includes(any));
      const start = wild < 0 ? segments.length : wild;
      const base = segments.slice(0, start).join('/');
      const pattern = [...segments.slice(start), '**', '*.ts'].join('/');
      for (const path of await scan.paths(base, pattern)) {
        const full = CodeLookup.normalize(
          base === '' ? path : `${base}/${path}`,
        );
        if (!full.split('/').includes('node_modules')) found.push(full);
      }
    }
    // Файлы процессов — прямо в processes/ корня слоя домена, вне модулей.
    const processes = CodeLookup.inDomainRoot(layout, PROCESSES_DIR);
    for (const path of await scan.paths(processes, '*.ts')) {
      found.push(`${processes}/${path}`);
    }
    return CodePaths.of(layout, found);
  }
}
