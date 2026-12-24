import type { Identified } from '#core/kernel/caller/caller';
import type { AgentModuleDeps } from './create-agent-module';

const TOOL_NAME = /^[A-Za-z0-9_-]{1,128}$/;

/** Свой инструмент пакета: кнопка в место приложения. */
export const OFFER_PLACE = 'offer_place';

/** Негодная настройка агента — отказ сборки с советом. */
export function checkDeps<U extends Identified>({
  prompt,
  limits,
  sets,
}: AgentModuleDeps<U>): void {
  if (prompt.trim() === '') {
    refuse('пустой prompt — опиши роль и манеру агента');
  }
  for (const field of ['perMonth', 'perDay', 'history'] as const) {
    const value = limits[field];
    if (value === undefined && field !== 'perMonth') continue;
    if (!(Number.isInteger(value) && Number(value) > 0)) {
      refuse(`limits.${field} — нужно целое больше нуля, получено ${value}`);
    }
  }
  checkTimeZone(limits.timeZone);
  checkNames(sets);
}

function checkTimeZone(timeZone: string): void {
  try {
    new Intl.DateTimeFormat('ru-RU', { timeZone });
  } catch {
    refuse(`limits.timeZone «${timeZone}» — такого часового пояса нет`);
  }
}

function checkNames<U extends Identified>(
  sets: AgentModuleDeps<U>['sets'],
): void {
  const names = new Set<string>();
  for (const { name } of sets) {
    if (names.has(name)) refuse(`набор ${name} подключён дважды`);
    names.add(name);
  }
  const taken = new Set([OFFER_PLACE]);
  for (const set of sets) {
    for (const { name } of set.tools()) {
      if (!TOOL_NAME.test(name)) {
        refuse(
          `инструмент «${name}» набора ${set.name} — нужны латиница, цифры, «_» и «-», до 128 знаков`,
        );
      }
      if (taken.has(name)) refuse(`имя инструмента ${name} занято`);
      taken.add(name);
    }
  }
}

function refuse(reason: string): never {
  throw new Error(`createAgentModule: ${reason}`);
}
