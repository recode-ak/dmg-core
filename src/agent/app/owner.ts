import * as v from 'valibot';
import { F } from '#core/kernel/fields/fields';

const Owner = F.uuid('спросившего');

/**
 * `uuid` спросившего так, как он записан: строчными. Негодный — исключение, в
 * UC это `SERVER_INTERNAL`.
 */
export function ownerId(uuid: string): string {
  return v.parse(Owner, uuid);
}
