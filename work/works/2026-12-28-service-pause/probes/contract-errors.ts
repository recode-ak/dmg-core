// bun work/works/2026-12-28-service-pause/probes/contract-errors.ts
// R-109: отказ чужого модуля в договоре — что говорит DefChecker у потребителя.
// Договоры stock и prices — одного сервиса; у чтения prices отказ STOCK_…
import * as v from 'valibot';
import { AggregateDef, allowAll, BaseEntityFields, ErrorDef, ModuleDef, UseCaseDef, F } from '#core/index';
import { ArchChecker } from '#core/arch/index';
import { AppDefChecker } from '#core/arch/app-def-checker';
import { ApiApp } from '#core/app/api-app/api-app';
import { remoteModule } from '#core/app/remote/remote-module';
import { testAppContext } from '#core/testing/app-context';
import { AppDef } from '#core/index';

const errorsOf = (prefix: string) => ErrorDef.define(prefix, { NOT_FOUND: { kind: 'not_found', label: 'Нет', description: 'Нет.' } });
const StockErrors = errorsOf('STOCK');
const PriceErrors = errorsOf('PRICE');
const ar = (name: string, errors: typeof StockErrors) => AggregateDef.define({ name, label: name, description: name, state: v.object(BaseEntityFields), events: {}, errors: errors as never });
const StockAr = ar('stock', StockErrors);
const PriceAr = ar('price', PriceErrors as never);
const uc = (name: string, aggregate: typeof StockAr, errors: unknown[]) => UseCaseDef.define({ name, label: name, description: name, type: 'query', aggregate, callers: ['user', 'system'], policy: allowAll, input: v.object({ id: F.string('Id') }), output: v.object({ n: F.int('Число') }), errors: errors as never });
const mod = (name: string, over: object) => ModuleDef.define({ name, label: name, description: name, external: true, dependsOn: [], aggregates: [], useCases: [], reactions: [], jobs: [], ...over } as never);
const GetStock = uc('getStock', StockAr, [StockErrors.NOT_FOUND]);
const GetPrice = uc('getPrice', PriceAr, [PriceErrors.NOT_FOUND, StockErrors.NOT_FOUND]);
const Stock = mod('stock', { aggregates: [StockAr], useCases: [GetStock] });
const PricesBare = mod('prices', { aggregates: [PriceAr], useCases: [GetPrice] });
const PricesDep = mod('prices', { aggregates: [PriceAr], useCases: [GetPrice], dependsOn: [Stock] });
const own = (...dependsOn: unknown[]) => ModuleDef.define({ name: 'cart', label: 'cart', description: 'cart', dependsOn, aggregates: [], useCases: [], reactions: [], jobs: [] } as never);
const show = (name: string, ...modules: never[]) => {
  const found = ArchChecker.defsOf(modules).check().map((x) => x.format());
  // MAN-15 — состав приложения.
  const app = new AppDefChecker(AppDef.define({ name: 'shop', label: 'shop', description: 'shop', modules } as never)).check().map((x) => x.format());
  console.log(name, '\n  Def:', found, '\n  AppDef:', app);
};
show('prices без dependsOn, stock тоже подключён', own(PricesBare, Stock) as never);
show('prices без dependsOn, stock не подключён', own(PricesBare) as never);
show('prices с dependsOn, stock у потребителя не назван', own(PricesDep) as never);
show('prices с dependsOn, оба названы', own(PricesDep, Stock) as never);

const StockInner = ModuleDef.define({ name: 'stock', label: 'stock', description: 'stock', dependsOn: [], aggregates: [StockAr], useCases: [GetStock], reactions: [], jobs: [] } as never);
show('prices с dependsOn на внутренний Def, а не на договор', own(mod('prices', { aggregates: [PriceAr], useCases: [GetPrice], dependsOn: [StockInner] })) as never);
const build = (name: string, ...defs: unknown[]) => {
  const { app } = testAppContext();
  try { new ApiApp(app, defs.map((def) => ({ def, create: (deps: never) => remoteModule(def as never, { dispatch: async () => { throw 1; } } as never, deps) })) as never); console.log(name, '— собралось'); } catch (e) { console.log(name, '— бросил:', (e as Error).message); }
};
build('ApiApp: только prices с dependsOn', PricesDep);
build('ApiApp: prices и stock', Stock, PricesDep);

// Чем грозят calls, ER и Job в договоре.
const Calling = UseCaseDef.define({ name: 'getPrice', label: 'getPrice', description: 'getPrice', type: 'query', aggregate: PriceAr, callers: ['user', 'system'], policy: allowAll, input: v.object({ id: F.string('Id') }), output: v.object({ n: F.int('Число') }), errors: [], calls: [GetStock] } as never) as typeof GetPrice;
show('calls в договоре, stock без dependsOn', own(mod('prices', { aggregates: [PriceAr], useCases: [Calling] })) as never);
show('calls в договоре на внутренний Def через dependsOn', own(mod('prices', { aggregates: [PriceAr], useCases: [Calling], dependsOn: [StockInner] })) as never);
for (const [what, over] of [['Job', { jobs: [{ name: 'j' }] }], ['реакция', { reactions: [{ name: 'r' }] }]] as const) build(`ApiApp: ${what} в договоре`, mod('prices', over));
