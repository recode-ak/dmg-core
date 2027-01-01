import { EDGE, isQuery, NODE } from '../web/graph/kinds';
import { WebGraph } from '../web/graph/web-graph';
import type {
  WebDocument,
  WebEdge,
  WebNode,
} from '../web/graph/web-graph.types';
import { edgeWords, lookOf } from '../web/lenses/words';
import { reconcile } from './reconcile';
import type { ServerManifest } from './server-manifest';
import type { ServerSnapshot } from './server-snapshot';
import { byDependencies } from './start-order';
import type {
  MapApp,
  MapCaller,
  MapChannel,
  MapLink,
  MapNeed,
  MapPart,
  MapTie,
  MapUse,
  SystemMap,
} from './system-map.types';

export type * from './system-map.types';

/** Приложение, в котором хозяин модуля не нашёлся. */
const UNOWNED = '?';
/** Связи с событием, которые значат «откликается на него». */
const LISTENS: readonly string[] = [
  EDGE.subscribes,
  EDGE.notifiedBy,
  EDGE.refreshedBy,
];

type Instance = ServerManifest['instances'][string];

/** Экземпляр из манифеста с тем, что о нём известно из графа. */
interface Side {
  readonly key: string;
  readonly instance: string;
  readonly app: string;
  readonly fields: Instance;
  readonly g: WebGraph | undefined;
  readonly label: string;
  readonly modules: MapPart[];
  readonly screens: MapPart[];
  readonly channels: MapChannel[];
}

/** Обращение из своего приложения к чужому или соседнему модулю. */
interface Call {
  readonly edge: WebEdge;
  readonly from: string;
  readonly module: WebNode;
  readonly target: WebNode;
}

/**
 * Карта сервера из манифеста и графов экземпляров (D-193): кто к кому
 * обращается и чей каждый внешний модуль. Со снимком — ещё версии с сервера и
 * расхождения. Файлов и сети не читает. `retiringLast` — для открытой сборки:
 * снятые не занимают у остальных ни номер, ни подпись чужого модуля.
 * @see src/system/system-map.test.ts
 */
export function buildSystemMap(
  manifest: ServerManifest,
  graphs: Readonly<Record<string, WebDocument>>,
  snapshot?: ServerSnapshot,
  { retiringLast = false }: { readonly retiringLast?: boolean } = {},
): SystemMap {
  return new Assembly(manifest, graphs, snapshot, retiringLast).map();
}

class Assembly {
  private readonly sides: Side[] = [];
  private readonly links = new Map<string, Draft>();
  private readonly notes = new Set<string>();
  private readonly unowned: MapPart[] = [];
  /** Где встал внешний модуль, к которому обращаются: ключи приложений */
  private readonly found = new Map<WebNode, readonly string[]>();
  /** Соседи на других серверах по `ownerApp` и модули, что у них зовут */
  private readonly far = new Map<string, MapPart[]>();

  constructor(
    private readonly manifest: ServerManifest,
    graphs: Readonly<Record<string, WebDocument>>,
    private readonly snapshot: ServerSnapshot | undefined,
    private readonly retiringLast: boolean,
  ) {
    const taken = new Map<string, number>();
    const twins = new Map<string, number>();
    for (const [name, fields] of Object.entries(manifest.instances)) {
      const app = fields.app ?? name;
      twins.set(app, (twins.get(app) ?? 0) + 1);
    }
    // Номер экземпляра снятые получают последними: у оставшихся в открытой
    // сборке от них не остаётся и следа.
    const numbers = new Map<string, number>();
    for (const [instance, fields] of this.ordered(
      Object.entries(manifest.instances),
      ([, one]) => one.retiring,
    )) {
      const app = fields.app ?? instance;
      const nth = (taken.get(app) ?? 0) + 1;
      taken.set(app, nth);
      numbers.set(instance, nth);
    }
    for (const [instance, fields] of Object.entries(manifest.instances)) {
      const app = fields.app ?? instance;
      const nth = numbers.get(instance) ?? 1;
      const doc = Object.hasOwn(graphs, instance)
        ? graphs[instance]
        : undefined;
      const g = doc ? new WebGraph(doc) : undefined;
      const title =
        g?.ofKind(NODE.app).find((node) => node.id === g.doc.app.name)?.label ??
        fields.title ??
        app;
      this.sides.push({
        key: nth === 1 ? app : `${app}~${nth}`,
        instance,
        app,
        fields,
        g,
        label: (twins.get(app) ?? 0) > 1 ? `${title} (${instance})` : title,
        modules: [],
        screens: [],
        channels: [],
      });
    }
  }

  map(): SystemMap {
    for (const side of this.sides) this.parts(side);
    // Подпись чужого модуля берётся у первого клиента, поэтому снятые — после.
    for (const side of this.ordered(this.sides, (one) => one.fields.retiring)) {
      if (side.g) this.calls(side, side.g);
    }
    const links = [...this.links.values()].map(
      (draft): MapLink => ({
        from: draft.from,
        to: draft.to,
        uses: [...draft.uses.values()],
        ...(draft.byName ? { byName: true } : {}),
        ...(draft.anyInstance ? { anyInstance: true } : {}),
      }),
    );
    const apps = this.sides.map((side) => this.app(side));
    for (const [name, modules] of this.far) {
      apps.push({ ...bareApp(name, this.outer(name), modules), away: true });
    }
    if (this.unowned.length > 0) apps.push(unownedApp(this.unowned));
    return {
      server: this.manifest.name,
      apps,
      links,
      declared: this.sides.flatMap((side) => this.declared(side)),
      ...this.order(links),
      notes: [...this.notes],
      ...this.checked(),
    };
  }

  private checked(): Pick<SystemMap, 'checked'> {
    if (!this.snapshot) return {};
    const divergences = [
      ...reconcile(this.manifest, this.snapshot),
      ...this.stale(this.snapshot.versions),
    ];
    return { checked: { at: this.snapshot.at, divergences } };
  }

  /** Графы не от той версии, что на сервере: связи на карте были бы чужими */
  private stale(versions: ServerSnapshot['versions']): string[] {
    return this.sides.flatMap(({ instance, g }) => {
      const label = Object.hasOwn(versions, instance) ? versions[instance] : '';
      // Подпись из одного SHA с графом не сравнить: коммита в нём нет.
      const number = label?.match(/^v?(\d+\.\d+\.\d+)/)?.[1];
      const built = g?.doc.app.version;
      return number && built && number !== built
        ? [`граф ${instance} — от версии ${built}, на сервере ${number}`]
        : [];
    });
  }

  /** Версия и то, что о приложении знает только снимок */
  private taken(side: Side): Pick<MapApp, 'version' | 'clients' | 'packages'> {
    const { instance, g } = side;
    if (!this.snapshot) return g ? { version: g.doc.app.version } : {};
    const own = <T>(record: Readonly<Record<string, T>>) =>
      Object.hasOwn(record, instance) ? record[instance] : undefined;
    const version = own(this.snapshot.versions);
    const clients = Object.entries(own(this.snapshot.clients) ?? {}).flatMap(
      ([neighbour, one]) =>
        this.keysOf(neighbour).map((key) => [key, one] as const),
    );
    const packages = Object.entries(own(this.snapshot.packages) ?? {});
    return {
      ...(version === undefined ? {} : { version }),
      ...(clients.length > 0 ? { clients: Object.fromEntries(clients) } : {}),
      ...(packages.length > 0
        ? {
            packages: packages.map(([name, one]) => ({ name, version: one })),
          }
        : {}),
    };
  }

  /** Ключи соседа из снимка: экземпляр этого сервера либо сосед на другом */
  private keysOf(neighbour: string): string[] {
    const here = this.sides.filter((one) => one.instance === neighbour);
    if (here.length > 0) return here.map(({ key }) => key);
    return this.far.has(neighbour) ? [neighbour] : [];
  }

  /** Подпись имени из `external` */
  private outer(name: string): string {
    return this.manifest.external?.[name] ?? name;
  }

  private app(side: Side): MapApp {
    const { key, instance, fields, g, label } = side;
    const root = g?.ofKind(NODE.app).find((node) => node.id === g.doc.app.name);
    return {
      key,
      instance,
      label,
      ...this.about(root?.description ?? fields.description),
      ...this.taken(side),
      page: g !== undefined,
      ...(fields.retiring ? { retiring: true } : {}),
      modules: side.modules,
      screens: side.screens,
      channels: side.channels,
      processes: Object.entries(fields.processes ?? {}).map(
        ([name, ports]) => ({ name, ports }),
      ),
      addresses: (fields.sites ?? []).flatMap(({ domain, paths }) =>
        paths.map((path) => domain + path),
      ),
      needs: (fields.needs ?? []).flatMap((need) => this.named(need)),
    };
  }

  /** Пояснение: из графа, у приложения без графа — из манифеста. */
  private about(text: string | undefined): { about?: string } {
    return text === undefined ? {} : { about: text };
  }

  /** `needs` называет приложение или чужую службу. */
  private named(need: string): MapNeed[] {
    if (this.isExternal(need)) {
      // Сосед уже стоит на карте — зависимость ведёт к нему, а не мимо.
      const node = this.far.has(need) ? { key: need } : {};
      return [{ ...node, label: this.outer(need) }];
    }
    return this.sides
      .filter((side) => side.app === need)
      .map(({ key, label }) => ({ key, label }));
  }

  /** Занять имя приложения ключу `external` манифест не даёт. */
  private isExternal(name: string): boolean {
    return Object.hasOwn(this.manifest.external ?? {}, name);
  }

  /** Свои модули, UI-модули и каналы приложения. */
  private parts(side: Side): void {
    const { g, key } = side;
    if (!g) return;
    for (const node of g.ofKind(NODE.module)) {
      if (node.props.external) continue;
      side.modules.push({
        ...partOf(`${key}/${rel(node.id)}`, node),
        counts: countsOf(g, node.id),
      });
    }
    const inChannel = new Set<string>();
    const channels = g.ofKind(NODE.uiApp).map((app) => {
      const own = new Set(
        g
          .out(app.id)
          .filter(
            (edge) => edge.kind === EDGE.includes || edge.kind === EDGE.entry,
          )
          .flatMap((edge) => g.ancestor(edge.to, NODE.uiModule)?.id ?? []),
      );
      for (const id of own) inChannel.add(id);
      return { app, own };
    });
    const modules = g.ofKind(NODE.uiModule);
    for (const node of modules) {
      side.screens.push({
        ...partOf(screenKey(key, node.id), node),
        counts: {
          screens: g
            .ofKind(NODE.screen)
            .filter((screen) => screen.id.startsWith(`${node.id}/`)).length,
        },
      });
    }
    for (const { app, own } of channels) {
      side.channels.push({
        key: `${key}/${app.id}`,
        label: app.label,
        parts: modules
          .filter((node) => own.has(node.id))
          .map((node) => screenKey(key, node.id)),
      });
    }
    const rest = modules.filter((node) => !inChannel.has(node.id));
    if (rest.length > 0) {
      side.channels.push({
        key: `${key}/-`,
        label: 'Без канала',
        parts: rest.map((node) => screenKey(key, node.id)),
      });
    }
  }

  /** `dependsOn` своих модулей там, где обращений не нашлось. */
  private declared(side: Side): MapTie[] {
    const { key, g } = side;
    if (!g) return [];
    return g.doc.edges.flatMap((edge): MapTie[] => {
      if (edge.kind !== EDGE.dependsOn) return [];
      const [source, target] = [g.node(edge.from), g.node(edge.to)];
      if (!source || source.props.external || !target) return [];
      const from = `${key}/${rel(source.id)}`;
      const homes = target.props.external ? this.homes(side, target) : [key];
      return homes
        .map((home) => ({ from, to: `${home}/${rel(target.id)}` }))
        .filter(({ to }) => !this.links.has(`${from}>${to}`));
    });
  }

  /** Приложения карты, где внешний модуль стоит; не стоит нигде — пусто. */
  private homes(side: Side, module: WebNode): string[] {
    const { ownerApp } = module.props;
    const name = rel(module.id);
    if (typeof ownerApp === 'string' && this.isExternal(ownerApp)) {
      const near = this.far.get(ownerApp) ?? [];
      return near.some(({ key }) => key === `${ownerApp}/${name}`)
        ? [ownerApp]
        : [];
    }
    const found = this.found.get(module);
    if (found) return [...found];
    return this.owners(side, module, [])
      .owners.filter((one) =>
        one.modules.some((part) => part.key === `${one.key}/${name}`),
      )
      .map((one) => one.key);
  }

  /** По порядку манифеста; при `retiringLast` всё под снос — в конце. */
  private ordered<T>(
    list: readonly T[],
    retiring: (one: T) => boolean | undefined,
  ): readonly T[] {
    if (!this.retiringLast) return list;
    return list.toSorted(
      (a, b) => Number(retiring(a) ?? false) - Number(retiring(b) ?? false),
    );
  }

  /** Обращения приложения: к соседним модулям своим и к модулям сервисов. */
  private calls(side: Side, g: WebGraph): void {
    const external = new Map<WebNode, Call[]>();
    for (const edge of g.doc.edges) {
      const call = this.callOf(side, g, edge);
      if (!call) continue;
      if (!call.module.props.external) {
        this.link(g, call, `${side.key}/${rel(call.module.id)}`);
        continue;
      }
      const list = external.get(call.module);
      if (list) list.push(call);
      else external.set(call.module, [call]);
    }
    for (const [module, calls] of external) {
      this.foreign(side, g, module, calls);
    }
  }

  private callOf(side: Side, g: WebGraph, edge: WebEdge): Call | undefined {
    const target = g.node(edge.to);
    // Этап пути лишь называет операцию.
    if (!target || edge.kind === EDGE.performs) return;
    const listens = target.kind === NODE.event && LISTENS.includes(edge.kind);
    if (target.kind !== NODE.useCase && !listens) return;
    const module = g.ancestor(edge.to, NODE.module);
    const source =
      g.ancestor(edge.from, NODE.module) ??
      g.ancestor(edge.from, NODE.uiModule) ??
      g.ancestor(edge.from, NODE.uiApp);
    if (!module || !source || source.id === module.id) return;
    // Что внутри копии чужого модуля — дело его хозяина.
    if (source.kind === NODE.module && source.props.external) return;
    const from =
      source.kind === NODE.module
        ? `${side.key}/${rel(source.id)}`
        : source.kind === NODE.uiModule
          ? screenKey(side.key, source.id)
          : this.channelItself(side, source);
    return { edge, from, module, target };
  }

  /** Кнопка и отклик самого мессенджера стоят вне разделов: часть — канал. */
  private channelItself(side: Side, app: WebNode): string {
    const key = screenKey(side.key, app.id);
    if (!side.screens.some((part) => part.key === key)) {
      side.screens.push({
        ...partOf(key, app),
        label: this.outside(side, app),
      });
      const channel = side.channels.find(
        (one) => one.key === `${side.key}/${app.id}`,
      );
      channel?.parts.push(key);
    }
    return key;
  }

  /** Канал у приложения один — называть его незачем. */
  private outside(side: Side, app: WebNode): string {
    const many = (side.g?.ofKind(NODE.uiApp).length ?? 0) > 1;
    return many ? `Вне UI-модулей — ${app.label}` : 'Вне UI-модулей';
  }

  /** Обращения к внешнему модулю: чей он и есть ли там то, что зовут. */
  private foreign(
    side: Side,
    g: WebGraph,
    module: WebNode,
    calls: readonly Call[],
  ): void {
    const name = rel(module.id);
    const { ownerApp } = module.props;
    if (typeof ownerApp === 'string' && this.isExternal(ownerApp)) {
      this.abroad(g, ownerApp, module, calls);
      return;
    }
    const used = [...new Set(calls.map((call) => rel(call.target.id)))];
    const { owners, byName, refusal } = this.owners(side, module, used);
    if (owners.length === 0) {
      this.notes.add(`${side.label} → «${module.label}»: ${refusal}`);
      const key = `${UNOWNED}/${name}`;
      if (!this.unowned.some((part) => part.key === key)) {
        this.unowned.push(partOf(key, module));
      }
      for (const call of calls) this.link(g, call, key);
      this.found.set(module, [UNOWNED]);
      return;
    }
    this.found.set(
      module,
      owners.map((owner) => owner.key),
    );
    for (const owner of owners) {
      const key = `${owner.key}/${name}`;
      if (!owner.modules.some((part) => part.key === key)) {
        owner.modules.push(partOf(key, module));
      }
      for (const call of calls) {
        const op = rel(call.target.id);
        if (owner.g && !has(owner.g, op)) {
          this.notes.add(
            `${side.label} обращается к «${call.target.label}» (${module.label}), а у приложения ${owner.label} такого нет: клиент знает то, чего в сервисе нет`,
          );
        }
        this.link(g, call, key, {
          byName,
          anyInstance: owners.length > 1,
        });
      }
    }
  }

  /** Хозяин на другом сервере: графа соседа нет — сверять операции не с чем */
  private abroad(
    g: WebGraph,
    neighbour: string,
    module: WebNode,
    calls: readonly Call[],
  ): void {
    const modules = this.far.get(neighbour) ?? [];
    this.far.set(neighbour, modules);
    const key = `${neighbour}/${rel(module.id)}`;
    if (!modules.some((part) => part.key === key)) {
      modules.push(partOf(key, module));
    }
    for (const call of calls) this.link(g, call, key);
  }

  /** Хозяин по `ownerApp`, а без него — по имени модуля. */
  private owners(
    side: Side,
    module: WebNode,
    used: readonly string[],
  ): {
    readonly owners: readonly Side[];
    readonly byName: boolean;
    readonly refusal?: string;
  } {
    const { ownerApp } = module.props;
    if (typeof ownerApp === 'string') {
      const owners = this.sides.filter((one) => one.app === ownerApp);
      return {
        owners,
        byName: false,
        refusal: `хозяин не найден — приложения «${ownerApp}» нет в манифесте`,
      };
    }
    return this.ownersByName(side, rel(module.id), used);
  }

  private ownersByName(
    side: Side,
    name: string,
    used: readonly string[],
  ): {
    readonly owners: readonly Side[];
    readonly byName: boolean;
    readonly refusal?: string;
  } {
    const namesakes = this.sides.filter(
      (one) =>
        one !== side &&
        one.g
          ?.ofKind(NODE.module)
          .some((node) => !node.props.external && rel(node.id) === name),
    );
    const apps = (list: readonly Side[]) =>
      new Set(list.map((one) => one.app)).size;
    if (apps(namesakes) <= 1) {
      return {
        owners: namesakes,
        byName: true,
        refusal: 'хозяин не назван — такого модуля ни у кого нет',
      };
    }
    const fit = namesakes.filter(
      (one) => one.g && used.every((op) => has(one.g as WebGraph, op)),
    );
    const list = namesakes.map((one) => one.label).join(', ');
    return {
      owners: apps(fit) === 1 ? fit : [],
      byName: true,
      refusal: `хозяин не назван — такой модуль есть у нескольких: ${list}`,
    };
  }

  private link(
    g: WebGraph,
    { edge, from, target }: Call,
    to: string,
    marks: { readonly byName?: boolean; readonly anyInstance?: boolean } = {},
  ): void {
    const id = `${from}>${to}`;
    let draft = this.links.get(id);
    if (!draft) {
      draft = { from, to, uses: new Map(), ...marks };
      this.links.set(id, draft);
    }
    const how = howOf(g, edge, target);
    const op = rel(target.id);
    const use = draft.uses.get(`${how} ${op}`) ?? {
      op,
      label: target.label,
      how,
      by: [],
    };
    draft.uses.set(`${how} ${op}`, use);
    const node = g.node(edge.from);
    if (!node) return;
    const caller: MapCaller = {
      label: node.label,
      word: lookOf(g, node).word,
    };
    if (
      !use.by.some(
        (one) => one.label === caller.label && one.word === caller.word,
      )
    ) {
      use.by.push(caller);
    }
  }

  /** Приложения по очереди подъёма: от кого зависят — раньше. */
  private order(
    links: readonly MapLink[],
  ): Pick<SystemMap, 'order' | 'circles'> {
    const home = (part: string) => part.slice(0, part.indexOf('/'));
    const needs = new Map(
      this.sides.map((side) => [
        side.key,
        new Set(
          (side.fields.needs ?? []).flatMap((need) =>
            this.sides.filter((one) => one.app === need).map((one) => one.key),
          ),
        ),
      ]),
    );
    for (const { from, to } of links) {
      const [a, b] = [home(from), home(to)];
      // Порядок подъёма — про этот сервер: чужие и неизвестные в нём не стоят.
      if (a !== b && needs.has(b)) needs.get(a)?.add(b);
    }
    return byDependencies(needs);
  }
}

interface Draft {
  readonly from: string;
  readonly to: string;
  readonly uses: Map<string, MapUse>;
  readonly byName?: boolean;
  readonly anyInstance?: boolean;
}

/** `id` без корня приложения: у клиента и сервиса корни разные. */
function rel(id: string): string {
  return id.slice(id.indexOf('/') + 1);
}

function screenKey(app: string, id: string): string {
  return `${app}/ui/${id}`;
}

/** Есть ли у приложения операция или событие под этим именем. */
function has(g: WebGraph, op: string): boolean {
  return g.node(`${g.doc.app.name}/${op}`) !== undefined;
}

function partOf(key: string, node: WebNode): MapPart {
  return { key, node: node.id, label: node.label, about: node.description };
}

function countsOf(g: WebGraph, module: string): MapPart['counts'] {
  const own = g.nodes.filter((node) => node.id.startsWith(`${module}/`));
  return {
    commands: own.filter((n) => n.kind === NODE.useCase && !isQuery(n)).length,
    queries: own.filter(isQuery).length,
    events: own.filter((n) => n.kind === NODE.event).length,
    jobs: own.filter((n) => n.kind === NODE.job).length,
  };
}

function howOf(g: WebGraph, edge: WebEdge, target: WebNode): string {
  if (target.kind === NODE.event) return 'слушает событие';
  if (edge.kind === EDGE.agentReads) {
    return edgeWords(g, EDGE.agentReads, 'out').toLowerCase();
  }
  return isQuery(target) ? 'спрашивает' : 'просит сделать';
}

function unownedApp(modules: MapPart[]): MapApp {
  return {
    instance: '',
    ...bareApp(UNOWNED, 'Хозяин не назван', modules),
  };
}

/** Приложение, о котором известно лишь то, что у него зовут */
function bareApp(key: string, label: string, modules: MapPart[]): MapApp {
  return {
    key,
    label,
    page: false,
    modules,
    screens: [],
    channels: [],
    processes: [],
    addresses: [],
    needs: [],
  };
}
