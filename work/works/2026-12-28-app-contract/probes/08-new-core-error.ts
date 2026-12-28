// bun work/works/2026-12-28-app-contract/probes/08-new-core-error.ts
// Правило модели «Когда отказ честен»: незнакомый код — отказ, если вид не `internal`.
// Прогон по нынешним базовым кодам ядра так, как их увидит приложение на ядре, где кода ещё не было.
import { CoreErrors } from '#core/index';

// Из описаний CoreErrors: первый запрос ещё идёт или уже исполнен — «ничего не записано» неверно.
const MAY_BE_WRITTEN = new Set(['REQUEST_CONFLICT', 'SERVICE_UNAVAILABLE', 'SERVER_INTERNAL']);
for (const { code, kind } of Object.values(CoreErrors)) {
  const said = kind === 'internal' ? 'не знаем' : 'отказ';
  const wrong = said === 'отказ' && MAY_BE_WRITTEN.has(code);
  console.log(`${code}/${kind}: по правилу — ${said}${wrong ? ' — НЕВЕРНО: дело может быть записано' : ''}`);
}
