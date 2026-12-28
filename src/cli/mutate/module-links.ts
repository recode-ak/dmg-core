/**
 * Связи модуля для графа импортов (D-184): какие имена берут у пути и что
 * отдаёт файл-вход. Пути даёт `Bun.Transpiler.scanImports` (типы он не
 * называет), имена — разбор текста без TypeScript; сомнение — в `*`: лишний
 * тест дешевле потерянного.
 * @see src/cli/mutate/module-links.test.ts
 */
export type ModuleLinks = {
  readonly imports: readonly {
    readonly path: string;
    readonly names: '*' | readonly string[];
  }[];
  /** Файл-вход: только `export … from`; имя наружу → имя в модуле; `*` — звезда */
  readonly entry?: readonly {
    readonly path: string;
    readonly names: '*' | ReadonlyMap<string, string>;
  }[];
};

/** Комментарии — пробелом; строки и шаблоны остаются: в них пути */
const TOKEN =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
/** `import … from` и `export … from`: слово, `type`, перечень, путь */
const FROM =
  /(?<![\w$.])(import|export)\s+(type\s+(?!from\b))?((?:[\w$]+\s*,\s*)?(?:\{[^{}]*\}|\*(?:\s*as\s+[\w$]+)?)|[\w$]+)\s*from\s*(['"])([^'"\n]+)\4;?/g;
/** Путь целиком: `import 'x'`, `import('x')`, `require('x')` */
const WHOLE = /(?<![\w$.])(?:import|require)\s*(?:\(\s*)?(['"])([^'"\n]+)\1/g;
/** Имя в скобках: `a`, `a as b`; `type a` — не связь */
const ITEM = /^([\w$]+)(?:\s+as\s+([\w$]+))?$/;
const TYPE_ITEM = /^type\s+(?!as\b)[\w$]/;

/** Одно имя перечня: у модуля и наружу */
type Name = { readonly own: string; readonly out: string };

/** Перечень `import`/`export … from` в имена; `*` — модуль целиком */
function clause(text: string): '*' | readonly Name[] {
  const braces = /\{([^{}]*)\}/.exec(text)?.[1];
  const head = text
    .replace(/\{[^{}]*\}/, '')
    .replace(/,/g, ' ')
    .trim();
  if (head.startsWith('*') || /\s\*/.test(head)) return '*';
  const names: Name[] = head === '' ? [] : [{ own: 'default', out: 'default' }];
  for (const item of braces?.split(',') ?? []) {
    const one = item.trim();
    if (one === '' || TYPE_ITEM.test(one)) continue;
    const [, own, out] = ITEM.exec(one) ?? [];
    if (own === undefined) return '*';
    names.push({ own, out: out ?? own });
  }
  return names;
}

/**
 * Связи модуля по тексту: `scanned` — пути импортов (`scanImports`),
 * `resolve` — файл по пути, у пакета без файла — `undefined`.
 */
export function moduleLinks(
  text: string,
  scanned: readonly string[],
  resolve: (spec: string) => string | undefined,
): ModuleLinks {
  const code = text.replace(TOKEN, (token) =>
    token.startsWith('/') ? ' ' : token,
  );
  const taken = new Map<string, '*' | Set<string>>();
  const take = (spec: string, names: '*' | readonly Name[]) => {
    const before = taken.get(spec) ?? new Set<string>();
    if (names === '*' || before === '*') taken.set(spec, '*');
    else taken.set(spec, new Set([...before, ...names.map((n) => n.own)]));
  };
  const entry: { spec: string; names: '*' | ReadonlyMap<string, string> }[] =
    [];
  let reexports = 0;
  const rest = code.replace(
    FROM,
    (all, word: string, type, list: string, _quote, spec: string) => {
      if (word === 'import') {
        if (type === undefined) take(spec, clause(list));
        return all;
      }
      reexports++;
      if (type !== undefined) return '';
      const names = clause(list);
      take(spec, names);
      const space = /^\*\s*as\s+([\w$]+)$/.exec(list)?.[1];
      entry.push({
        spec,
        names:
          space !== undefined
            ? new Map([[space, '*']])
            : names === '*'
              ? '*'
              : new Map(names.map((n) => [n.out, n.own])),
      });
      return '';
    },
  );
  for (const [, , spec = ''] of code.matchAll(WHOLE)) take(spec, '*');
  const imports = scanned.flatMap((spec) => {
    const path = resolve(spec);
    if (path === undefined) return [];
    const names = taken.get(spec);
    // Путь есть, а имён разбор не дал — все имена.
    const all = names === undefined || names === '*' || names.size === 0;
    return [{ path, names: all ? ('*' as const) : [...names] }];
  });
  if (reexports === 0 || /[^\s;]/.test(rest)) return { imports };
  return {
    imports,
    entry: entry.flatMap(({ spec, names }) => {
      const path = resolve(spec);
      return path === undefined ? [] : [{ path, names }];
    }),
  };
}
