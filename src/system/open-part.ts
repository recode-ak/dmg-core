import type { ServerManifest } from './server-manifest';
import type { MapApp, MapLink, MapPart, SystemMap } from './system-map.types';

type Instance = ServerManifest['instances'][string];

/** Приложение, которое идёт в сеть, и его запись в манифесте. */
type Kept = readonly [app: MapApp, fields: Instance];

/**
 * Карта для сети: не вырезанная из готовой, а собранная заново из
 * названных полей — новое поле туда само не попадёт. Снятое (`retiring`) и
 * «Хозяин не назван» не идут вовсе, вместе со связями; хозяин модуля к этому
 * времени уже найден. Сосед на другом сервере идёт, пока его зовут, — под
 * именем из `ownerApp`: `external` в сеть не идёт. Карту на вход собирают с
 * `retiringLast`.
 * @see src/system/open-part.test.ts
 */
export function openPart(map: SystemMap, manifest: ServerManifest): SystemMap {
  const kept = map.apps.flatMap((app): Kept[] => {
    // «Хозяин не назван» экземпляром манифеста не бывает.
    const fields = Object.entries(manifest.instances).find(
      ([instance]) => instance === app.instance,
    )?.[1];
    return fields && !fields.retiring ? [[app, fields]] : [];
  });
  const alive = new Set(kept.map(([app]) => app.key));
  const home = (part: string) => part.slice(0, part.indexOf('/'));
  const far = map.apps.filter(
    (app) =>
      app.away &&
      map.links.some(
        ({ from, to }) => alive.has(home(from)) && home(to) === app.key,
      ),
  );
  for (const app of far) alive.add(app.key);
  const links = map.links.filter(
    ({ from, to }) => alive.has(home(from)) && alive.has(home(to)),
  );
  const used = new Set(links.flatMap(({ from, to }) => [from, to]));
  const apps = [
    ...kept.map((one) => openApp(one, { kept, alive, manifest, used })),
    ...far.map((app) => openAway(app, used)),
  ];
  const parts = new Set(apps.flatMap((app) => app.modules.map((m) => m.key)));
  return {
    open: true,
    apps,
    links: links.map(openLink),
    declared: map.declared
      .filter(({ from, to }) => parts.has(from) && parts.has(to))
      .map(({ from, to }) => ({ from, to })),
    ...{ order: [], circles: [], notes: [] },
    ...(map.checked ? { checked: { at: map.checked.at } } : {}),
  };
}

/** Что об остальной открытой карте нужно приложению */
interface Around {
  readonly kept: readonly Kept[];
  /** Ключи всех, кто на карте остался */
  readonly alive: ReadonlySet<string>;
  readonly manifest: ServerManifest;
  /** Части, у которых есть связь */
  readonly used: ReadonlySet<string>;
}

function openApp(
  [app, fields]: Kept,
  { kept, alive, manifest, used }: Around,
): MapApp {
  const { key, about, version, page } = app;
  // Свой модуль знает, что в нём; названный клиентом живёт, пока его зовут.
  const shown = (part: MapPart) =>
    part.counts !== undefined || used.has(part.key);
  const screens = app.screens.filter(shown);
  const inside = new Set(screens.map((part) => part.key));
  const clients = Object.entries(app.clients ?? {}).filter(([neighbour]) =>
    alive.has(neighbour),
  );
  const domains = (fields.sites ?? [])
    .filter((site) => site.open)
    .map((site) => site.domain);
  return {
    key,
    label: openLabel(app, kept, manifest),
    ...(about === undefined ? {} : { about }),
    ...(version === undefined ? {} : { version }),
    ...(clients.length > 0 ? { clients: Object.fromEntries(clients) } : {}),
    page,
    modules: app.modules.filter(shown).map(openPartOf),
    screens: screens.map(openPartOf),
    channels: app.channels.map((channel) => ({
      key: channel.key,
      label: channel.label,
      parts: channel.parts.filter((part) => inside.has(part)),
    })),
    processes: [],
    addresses: [...new Set(domains)],
    needs: [],
  };
}

function openAway({ key, modules }: MapApp, used: ReadonlySet<string>): MapApp {
  return {
    key,
    label: key,
    page: false,
    modules: modules.filter((part) => used.has(part.key)).map(openPartOf),
    screens: [],
    channels: [],
    processes: [],
    addresses: [],
    needs: [],
  };
}

/**
 * Двойников на карте различает имя экземпляра, а оно в сеть не идёт: вместо
 * него — номер, и только если двойник остался.
 */
function openLabel(
  { key, instance, label }: MapApp,
  kept: readonly Kept[],
  manifest: ServerManifest,
): string {
  const appOf = (name: string, fields: Instance | undefined) =>
    fields?.app ?? name;
  const [app, nth = '1'] = key.split('~');
  const twins = Object.entries(manifest.instances).filter(
    ([name, fields]) => appOf(name, fields) === app,
  );
  const suffix = ` (${instance})`;
  const title = twins.length > 1 ? label.slice(0, -suffix.length) : label;
  const left = kept.filter(([other]) => other.key.split('~')[0] === app);
  return left.length > 1 ? `${title} (${nth})` : title;
}

function openPartOf({ key, node, label, about, counts }: MapPart): MapPart {
  if (!counts) return { key, node, label, about };
  const { commands, queries, events, jobs, screens } = counts;
  return {
    ...{ key, node, label, about },
    counts: { commands, queries, events, jobs, screens },
  };
}

function openLink({ from, to, uses }: MapLink): MapLink {
  return {
    from,
    to,
    uses: uses.map(({ op, label, how, by }) => ({
      ...{ op, label, how },
      by: by.map((caller) => ({ label: caller.label, word: caller.word })),
    })),
  };
}
