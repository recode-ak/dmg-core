import type { ServerManifest } from './server-manifest';
import type { ServerSnapshot } from './server-snapshot';

/**
 * Расхождения манифеста и снимка в обе стороны, по строке на каждое. Версия,
 * которую не сняли, расхождением не считается.
 * @see src/system/reconcile.test.ts
 */
export function reconcile(
  manifest: ServerManifest,
  snapshot: ServerSnapshot,
): string[] {
  return [
    ...processes(manifest, snapshot),
    ...ports(manifest, snapshot),
    ...addresses(manifest, snapshot),
  ];
}

function processes(
  { instances }: ServerManifest,
  { processes: running, watched }: ServerSnapshot,
): string[] {
  const listed = new Set<string>();
  const lines: string[] = [];
  const unwatched: string[] = [];
  for (const [instance, fields] of Object.entries(instances)) {
    for (const name of Object.keys(fields.processes ?? {})) {
      listed.add(name);
      const line = `процесс ${name} (${instance})`;
      if (!Object.hasOwn(running, name)) {
        lines.push(`${line} — в манифесте есть, на сервере нет`);
      } else if (!running[name]) {
        lines.push(`${line} — стоит`);
      } else if (!fields.retiring && !watched.includes(name)) {
        unwatched.push(`${line} — работает без присмотра`);
      }
    }
  }
  for (const name of Object.keys(running)) {
    if (!listed.has(name)) {
      lines.push(`процесс ${name} — на сервере есть, в манифесте нет`);
    }
  }
  return [...lines, ...unwatched];
}

function ports(manifest: ServerManifest, snapshot: ServerSnapshot): string[] {
  // Порты самой машины и порты процессов: номер → чей.
  const machine = Object.entries(manifest.ports ?? {});
  const owners = new Map<number, string>(
    machine.map(([number, label]) => [Number(number), label]),
  );
  for (const [instance, fields] of Object.entries(manifest.instances)) {
    for (const number of Object.values(fields.processes ?? {}).flat()) {
      owners.set(number, instance);
    }
  }
  const named = (number: number) => {
    const owner = owners.get(number);
    return owner === undefined ? `порт ${number}` : `порт ${number} (${owner})`;
  };
  const listened = new Set(snapshot.ports);
  const open = new Set(machine.map(([number]) => Number(number)));
  return [
    ...sorted(owners.keys())
      .filter((number) => !listened.has(number))
      .map((number) => `${named(number)} — в манифесте есть, никто не слушает`),
    ...sorted(listened)
      .filter((number) => !owners.has(number))
      .map((number) => `порт ${number} — слушают, в манифесте нет`),
    ...sorted(new Set(snapshot.outside))
      .filter((number) => !open.has(number))
      .map((number) => `${named(number)} — открыт наружу`),
  ];
}

function addresses(
  { instances }: ServerManifest,
  { sites }: ServerSnapshot,
): string[] {
  const all = (list: readonly { domain: string; paths: string[] }[]) =>
    list.flatMap(({ domain, paths }) => paths.map((path) => domain + path));
  const served = new Set(all(sites));
  const listed = new Set<string>();
  const lines: string[] = [];
  for (const [instance, fields] of Object.entries(instances)) {
    for (const address of all(fields.sites ?? [])) {
      listed.add(address);
      if (!served.has(address)) {
        lines.push(
          `адрес ${address} (${instance}) — в манифесте есть, на сервере нет`,
        );
      }
    }
  }
  for (const address of served) {
    if (!listed.has(address)) {
      lines.push(`адрес ${address} — на сервере есть, в манифесте нет`);
    }
  }
  return lines;
}

function sorted(numbers: Iterable<number>): number[] {
  return [...numbers].sort((a, b) => a - b);
}
