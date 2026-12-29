import { AddressCodec, type AddressJson } from 'dmg-ui';
import {
  type AppGiven,
  type ModuleEntry,
  type ModuleSlot,
  type ModuleSlotGiven,
  type PageClient,
  type PageRegionName,
  type PageSession,
  PageUrls,
  type PageViewState,
  RegionModules,
  type ViewSource,
} from '../index';
import type { PageClientSpec } from '../client/page-client.types';
import { type RegionPlace, regionPlace } from './region-place';

/** Полоса над областью: закрыть и что стоит на её месте. */
export type RegionBar = {
  readonly region: PageRegionName;
  readonly open: boolean;
  readonly closable: boolean;
  /** Область впереди: на узком экране соседняя не видна. */
  readonly front: boolean;
  readonly place: RegionPlace;
  /**
   * Прежнего экрана в месте нет — `main` ещё не показана или чтение прервано:
   * очертания без задержки, как в заготовке.
   */
  readonly first: boolean;
  /** Путь экрана области; нет адреса — нет и пути. */
  readonly href: string | undefined;
};

/** Полоса над страницей: связь, вход и новый выпуск. */
export type PageNotice = {
  readonly link: AppGiven['link'];
  readonly outdated: boolean;
  /** Связи нет: время, на которое показаны данные, — «19:05». */
  readonly since?: string;
};

export type ModuleShellSpec<Target> = Pick<PageClientSpec, 'app' | 'routes' | 'placements'> & {
  readonly client: Pick<
    PageClient,
    'route' | 'openLink' | 'retry' | 'close' | 'source' | 'session'
  >;
  readonly entries: readonly ModuleEntry<Target>[];
  /** Часы страницы, мс. */
  readonly now: () => number;
  /** Тема системы. */
  readonly theme: ViewSource<AppGiven['theme']>;
  /** Сбой перехода или модуля: только факт и имя раздела, без данных. */
  fault(module?: string): void;
};

const REGIONS: readonly PageRegionName[] = ['main', 'side', 'modal'];

/** Правила каркаса: переходы, данное модулям, полосы областей. */
export class ModuleShell<Target> {
  private readonly urls: PageUrls;
  private readonly codec: AddressCodec;

  /** Данное приложения модулям — из связи и контекста клиента. */
  readonly app: ViewSource<AppGiven>;

  private signedOut = false;
  private released = false;
  /** Область, экран в которой открыли последним. */
  private front: PageRegionName = 'main';
  /** Когда пропала связь — «19:05»; есть связь — пусто. */
  private since: string | undefined;
  private shown = false;
  /** Соседние области, экран в которых был показан и ушёл с заметкой. */
  private readonly left = new Set<PageRegionName>();
  /** Кто ждёт перемен самого каркаса: конец входа и новый выпуск. */
  private readonly own = new Set<() => void>();

  constructor(private readonly spec: ModuleShellSpec<Target>) {
    this.urls = new PageUrls({ app: spec.app, routes: spec.routes });
    this.codec = new AddressCodec(spec.app.set);
    // Раньше слушателей полос: им — уже с новой областью впереди.
    for (const region of REGIONS) this.track(region);
    this.trackOutage();
    this.app = {
      get: () => this.appOf(spec.client.session().get()),
      subscribe: (listener) => {
        const tell = () => listener(this.app.get());
        const stop = spec.client.session().subscribe(tell);
        // Новый выпуск данного модулей не меняет: им — только конец входа.
        let heard = this.signedOut;
        const own = () => {
          if (heard === this.signedOut) return;
          heard = this.signedOut;
          tell();
        };
        this.own.add(own);
        let theme = spec.theme.get();
        const stopTheme = spec.theme.subscribe((next) => {
          if (next === theme) return;
          theme = next;
          tell();
        });
        return () => {
          stop();
          stopTheme();
          this.own.delete(own);
        };
      },
    };
  }

  /** Когда связь пропала: раз за обрыв, при связи — ничего. */
  private trackOutage(): void {
    this.spec.client.session().subscribe(({ link, context }) => {
      if (link !== 'offline') this.since = undefined;
      else {
        const { locale, timeZone } = context;
        this.since ??= new Intl.DateTimeFormat(locale, {
          hour: '2-digit',
          minute: '2-digit',
          timeZone,
        }).format(this.spec.now());
      }
    });
  }

  private track(region: PageRegionName): void {
    let before: PageViewState | undefined;
    this.spec.client.source(region).subscribe((state) => {
      if (region === 'main' && state.status === 'ready') this.shown = true;
      this.trackLeft(region, before, state);
      if (region === 'modal') {
        before = state;
        return;
      }
      if (ModuleShell.opened(before, state)) this.front = region;
      else if (region === 'side' && state.status === 'empty') {
        // Слово вместо экрана (нет такой, не открылось) тоже впереди — раз,
        // когда встало; повтор той же заметки переднюю область не меняет.
        if (state.note === undefined || this.left.has(region)) {
          this.front = 'main';
        } else if (before?.status !== 'empty' || before.note === undefined) {
          this.front = region;
        }
      }
      before = state;
    });
  }

  /**
   * Пусто с заметкой сразу после показанного экрана — он завершился, если
   * область не говорит, что экран не открылся (`failed`). Показанный — и отказ.
   */
  private trackLeft(
    region: PageRegionName,
    before: PageViewState | undefined,
    state: PageViewState,
  ): void {
    if (region === 'main') return;
    if (state.status !== 'empty' || state.note === undefined) {
      this.left.delete(region);
      return;
    }
    const shown = before?.status === 'ready' || before?.status === 'refused';
    if (shown && !state.failed) this.left.add(region);
  }

  /**
   * Новое открытие в области: `loading` ставит только оно, в том числе того же
   * адреса. Обрыв связи публикует ту же загрузку заново, но с пометкой.
   */
  private static opened(
    before: PageViewState | undefined,
    state: PageViewState,
  ): boolean {
    if (state === before || state.status !== 'loading') return false;
    return before?.status !== 'loading' || before.stale === state.stale;
  }

  notice(): PageNotice {
    const { link } = this.app.get();
    return {
      link,
      outdated: this.released,
      // Пока ни один экран не прочитан, данных нет — и времени у них тоже.
      ...(link === 'offline' && this.shown && this.since !== undefined
        ? { since: this.since }
        : {}),
    };
  }

  /** Полоса — сейчас и на каждую смену. */
  watchNotice(listener: (notice: PageNotice) => void): () => void {
    const tell = () => listener(this.notice());
    const stop = this.spec.client.session().subscribe(tell);
    this.own.add(tell);
    return () => {
      stop();
      this.own.delete(tell);
    };
  }

  /** Вход кончился: модули и полоса узнают, соединяться больше нечем. */
  readonly signOut = (): void => {
    this.signedOut = true;
    this.changed();
  };

  /** Вышел новый выпуск. */
  readonly outdated = (): void => {
    this.released = true;
    this.changed();
  };

  private changed(): void {
    for (const listener of this.own) listener();
  }

  private appOf({ link, context }: PageSession): AppGiven {
    const { locale, timeZone, readOnly, delegate, subject } = context;
    return {
      locale,
      timeZone,
      theme: this.spec.theme.get(),
      link: this.signedOut ? 'signed-out' : link,
      readOnly,
      own: { delegate, ...(subject === undefined ? {} : { subject }) },
    };
  }

  readonly fault = (module?: string): void => this.spec.fault(module);

  /** Переход по адресу страницы: экран с размещением — в свою область. */
  readonly follow = async (href: string): Promise<void> => {
    const address = this.urls.parse(href);
    const placed =
      address.ok &&
      (this.spec.placements ?? []).some(
        (placement) => placement.screen === address.value.screen,
      );
    try {
      await (address.ok && placed
        ? this.spec.client.openLink(this.codec.encode(address.value))
        : this.spec.client.route(href));
    } catch {
      this.spec.fault();
    }
  };

  /**
   * «Повторить»: последний адрес области открывается заново в ней же. Ответ —
   * область к концу чтения не ушла на другой экран.
   */
  readonly retry = async (region: PageRegionName): Promise<boolean> => {
    if (this.app.get().link === 'offline') return true;
    const { client } = this.spec;
    const address = () => client.source(region).get().address;
    const reading = client.retry(region);
    const asked = JSON.stringify(address());
    try {
      await reading;
    } catch {
      this.spec.fault();
    }
    const now = address();
    return now === undefined || JSON.stringify(now) === asked;
  };

  readonly close = (region: PageRegionName): void => {
    if (region !== 'main') this.spec.client.close(region);
  };

  /** Связать место с областью; возврат — отвязать. */
  readonly connect = (
    region: PageRegionName,
    slot: ModuleSlot<Target>,
  ): (() => void) =>
    new RegionModules({
      client: this.spec.client,
      region,
      slot,
      entries: this.spec.entries,
      app: this.app,
      at: (address) => this.at(region, address),
    }).start();

  at(region: PageRegionName, json: AddressJson): ModuleSlotGiven['at'] {
    return { kind: 'page', region, href: this.hrefOf(json) };
  }

  /** Экран без своего адреса — `/`. */
  private hrefOf(json: AddressJson): string {
    const address = this.codec.decode(json);
    const href = address.ok ? this.urls.url(address.value) : undefined;
    return href ?? '/';
  }

  bars(): readonly RegionBar[] {
    return REGIONS.map((region) =>
      this.bar(region, this.spec.client.source(region).get()),
    );
  }

  /** Полосы на каждую смену любой области, связи и входа. */
  watch(listener: (bars: readonly RegionBar[]) => void): () => void {
    const tell = () => listener(this.bars());
    const stops = REGIONS.map((region) =>
      this.spec.client.source(region).subscribe(tell),
    );
    let link = this.app.get().link;
    const changed = () => {
      if (link === this.app.get().link) return;
      link = this.app.get().link;
      tell();
    };
    stops.push(this.spec.client.session().subscribe(changed));
    this.own.add(changed);
    return () => {
      for (const stop of stops) stop();
      this.own.delete(changed);
    };
  }

  private bar(region: PageRegionName, state: PageViewState): RegionBar {
    const app = this.app.get();
    const place = regionPlace(region, state, {
      link: app.link,
      guest: app.own?.subject === undefined,
      left: this.left.has(region),
    });
    return {
      region,
      open: place.kind !== 'closed',
      closable: region !== 'main',
      front: region === this.front,
      place,
      // Отказ в `loading` — прерванное чтение: его текст не «прежний экран».
      first:
        (region === 'main' && !this.shown) ||
        (state.status === 'refused' && place.kind === 'loading'),
      href:
        state.address === undefined ? undefined : this.hrefOf(state.address),
    };
  }
}
