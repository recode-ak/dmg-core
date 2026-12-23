import { isCommand, NODE } from './kinds';
import type { WebGraph } from './web-graph';
import type { PolicyProps, WebNode } from './web-graph.types';

/**
 * Как роли сочетаются в правиле: `one` — роль одна, `any` — хватит любой,
 * `all` — нужны все, `mixed` — «и» внутри «или» либо наоборот.
 */
export type RoleMode = 'one' | 'any' | 'all' | 'mixed';

/** Действия с одним и тем же набором ролей. */
export interface Permission {
  readonly key: string;
  readonly mode: RoleMode;
  readonly roles: readonly string[];
  readonly operations: readonly WebNode[];
}

export const ANYONE = 'Любой, кто вошёл';
export const EVEN_GUEST = 'Любой, даже гость';
export const NO_RULE = 'Правило не названо';

/** Команды, которые вправе вызвать человек, — по ролям из правил допуска. */
export function permissions(g: WebGraph): Permission[] {
  const groups = new Map<string, Permission & { operations: WebNode[] }>();
  for (const operation of g.ofKind(NODE.useCase).filter(isCommand)) {
    const { callers = [], policy } = operation.props;
    if (!callers.some((who) => who !== 'system')) continue;
    const anyone = callers.includes('guest') ? EVEN_GUEST : ANYONE;
    const roles = [...new Set(rolesOf(policy, anyone))];
    const mode = roles.length > 1 ? modeOf(policy) : 'one';
    const key = `${mode}:${[...roles].sort().join('|')}`;
    const known = groups.get(key);
    if (known) known.operations.push(operation);
    else groups.set(key, { key, mode, roles, operations: [operation] });
  }
  return [...groups.values()];
}

function rolesOf(policy: PolicyProps | undefined, anyone: string): string[] {
  if (policy?.op === 'allowAll') return [anyone];
  if (policy?.rules && policy.rules.length > 0)
    return policy.rules.flatMap((rule) => rolesOf(rule, anyone));
  return [policy?.label ?? NO_RULE];
}

function modeOf(policy: PolicyProps | undefined): RoleMode {
  const rules = policy?.rules ?? [];
  // Составное из одного правила — это само правило.
  if (rules.length === 1) return modeOf(rules[0]);
  if (rules.some((rule) => (rule.rules?.length ?? 0) > 1)) return 'mixed';
  return policy?.op === 'allOf' ? 'all' : 'any';
}
