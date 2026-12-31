/**
 * Одноразовый макет карты системы: графы приложений → одна страница.
 * Вызов: bun system-map.ts <каталог графов> <куда.html>. В каталоге — scl.json, dev.json, pls.json, users.json
 * (`dmg-core graph --out`). В продукт не идёт: форму решает проектирование.
 */
const [dir, out] = process.argv.slice(2);
if (!dir || !out) throw new Error('system-map: нужны каталог графов и путь страницы');
type N = { id: string; kind: string; label: string; description: string; props: Record<string, unknown> };
type E = { kind: string; from: string; to: string };
type G = { app: { name: string; version: string }; nodes: N[]; edges: E[] };
const KEYS = ['scl', 'dev', 'pls', 'users'];
const LEVEL: Record<string, number> = { scl: 0, dev: 0, pls: 1, users: 2 };
const g: Record<string, G> = {};
await Promise.all(KEYS.map(async (k) => { g[k] = await Bun.file(`${dir}/${k}.json`).json(); }));
const rel = (id: string) => id.split('/').slice(1).join('/');
const own = new Map<string, string>();
for (const k of KEYS) for (const n of g[k]!.nodes) if (n.kind === 'module' && !n.props.external) own.set(rel(n.id), k);

const apps = KEYS.map((k) => {
  const { nodes, app } = g[k]!;
  const count = (id: string, f: (n: N) => boolean) => nodes.filter((n) => n.id.startsWith(`${id}/`) && f(n)).length;
  return {
    key: k, name: app.name, version: app.version, level: LEVEL[k],
    label: nodes.find((n) => n.kind === 'app')!.label, about: nodes.find((n) => n.kind === 'app')!.description,
    modules: nodes.filter((n) => n.kind === 'module' && !n.props.external).map((n) => ({
      id: `${k}:${rel(n.id)}`, label: n.label, about: n.description,
      commands: count(n.id, (x) => x.kind === 'useCase' && x.props.type !== 'query'),
      queries: count(n.id, (x) => x.kind === 'useCase' && x.props.type === 'query'),
      events: count(n.id, (x) => x.kind === 'event'), jobs: count(n.id, (x) => x.kind === 'job'),
    })),
    channels: nodes.filter((n) => n.kind === 'uiApp').map((n) => n.label),
    screens: nodes.filter((n) => n.kind === 'uiModule').map((n) => ({
      id: `${k}:ui:${rel(n.id)}`, label: n.label, about: n.description, screens: count(n.id, (x) => x.kind === 'screen'),
    })),
  };
});

/** Связь — обращение к операции или подписка на событие; ошибки, правила и агрегаты связью не считаются. */
type Use = { id: string; label: string; how: string; by: string[] };
const links = new Map<string, { from: string; to: string; uses: Map<string, Use> }>();
for (const k of KEYS) {
  const byId = new Map(g[k]!.nodes.map((n) => [n.id, n]));
  const up = (id: string, kind: string) => {
    for (let s = id.split('/'); s.length; s = s.slice(0, -1)) { const n = byId.get(s.join('/')); if (n?.kind === kind) return n; }
  };
  for (const e of g[k]!.edges) {
    const target = byId.get(e.to);
    if (!target || (target.kind !== 'useCase' && !(target.kind === 'event' && e.kind === 'subscribes'))) continue;
    const toModule = up(e.to, 'module');
    const src = up(e.from, 'module') ?? up(e.from, 'uiModule');
    if (!toModule || !src || src.id === toModule.id || (src.kind === 'module' && src.props.external)) continue;
    const from = src.kind === 'module' ? `${k}:${rel(src.id)}` : `${k}:ui:${rel(src.id)}`;
    const to = `${own.get(rel(toModule.id)) ?? '?'}:${rel(toModule.id)}`;
    const link = links.get(`${from}>${to}`) ?? { from, to, uses: new Map<string, Use>() };
    links.set(`${from}>${to}`, link);
    const how = target.kind === 'event' ? 'слушает событие' : target.props.type === 'query' ? 'спрашивает' : 'просит сделать';
    const use = link.uses.get(rel(e.to)) ?? { id: rel(e.to), label: target.label, how, by: [] };
    const by = byId.get(e.from)?.label ?? e.from;
    if (!use.by.includes(by)) use.by.push(by);
    link.uses.set(use.id, use);
  }
}
const data = { apps, links: [...links.values()].map((l) => ({ ...l, uses: [...l.uses.values()] })) };
const page = await Bun.file(`${import.meta.dir}/system-map.html`).text();
await Bun.write(out, page.replace('/*DATA*/null', () => JSON.stringify(data).replaceAll('<', '\\u003c')));
const cross = data.links.filter((l) => l.from.split(':')[0] !== l.to.split(':')[0]);
console.log(`Записан ${out}: приложений ${apps.length}, модулей ${apps.reduce((s, a) => s + a.modules.length, 0)}, модулей экранов ${apps.reduce((s, a) => s + a.screens.length, 0)}, связей ${data.links.length}, между приложениями ${cross.length}, без хозяина ${data.links.filter((l) => l.to.startsWith('?')).length}`);
