/**
 * Карта сервера — то, что видит её страница. Своего формата у неё нет и наружу
 * она не экспортируется (D-193).
 */
export interface SystemMap {
  /** Имя сервера из манифеста; в открытой сборке его нет */
  readonly server?: string;
  /** Открытая сборка: чего в ней нет, о том страница молчит */
  readonly open?: true;
  /** `false` — карта собрана одна: ссылок на страницы приложений нет */
  readonly pages?: false;
  readonly apps: readonly MapApp[];
  readonly links: readonly MapLink[];
  /** Записанные зависимости модулей, за которыми обращений в графе не видно */
  readonly declared: readonly MapTie[];
  /** Ключи приложений по очереди подъёма: внутри шага — в любом порядке */
  readonly order: readonly (readonly string[])[];
  /** Приложения, зависящие друг от друга по кругу */
  readonly circles: readonly (readonly string[])[];
  /** Что в карте неясно или расходится — словами */
  readonly notes: readonly string[];
  /** Сверка со снимком сервера; нет — не сверяли */
  readonly checked?: {
    /** Когда снят снимок, дата ISO */
    readonly at: string;
    /** В открытой сборке их нет */
    readonly divergences?: readonly string[];
  };
}

export interface MapApp {
  /** Имя приложения, у второго экземпляра — с `~2`: каталог его страницы */
  readonly key: string;
  /** Имя экземпляра; в открытую сборку не идёт */
  readonly instance?: string;
  readonly label: string;
  readonly about?: string;
  /** После сверки — из снимка, без неё — из графа */
  readonly version?: string;
  /** Версии клиентов соседей по их ключам; только из снимка */
  readonly clients?: Readonly<Record<string, string>>;
  /** Версии общих пакетов; только из снимка */
  readonly packages?: readonly MapPackage[];
  /** Есть граф — есть страница приложения */
  readonly page: boolean;
  readonly retiring?: true;
  /**
   * Сосед на другом сервере (имя из `external`): графа и версии его здесь нет,
   * внутри только модули, к которым отсюда обращаются. В открытой сборке
   * пометки нет.
   */
  readonly away?: true;
  readonly modules: readonly MapPart[];
  readonly screens: readonly MapPart[];
  readonly channels: readonly MapChannel[];
  readonly processes: readonly {
    readonly name: string;
    readonly ports: readonly number[];
  }[];
  /** Домен с путём, в открытой сборке — только домен, что открывает человек */
  readonly addresses: readonly string[];
  /** От чего зависит по манифесту, а не по графу */
  readonly needs: readonly MapNeed[];
}

export interface MapPackage {
  readonly name: string;
  readonly version: string;
}

export interface MapNeed {
  readonly label: string;
  /** Приложение этого сервера; нет — чужая служба */
  readonly key?: string;
}

/** Канал для людей и UI-модули, которые в нём есть */
export interface MapChannel {
  readonly key: string;
  readonly label: string;
  readonly parts: string[];
}

/** Модуль сервера либо UI-модуль */
export interface MapPart {
  readonly key: string;
  /** `id` узла в графе приложения: им открывается его страница */
  readonly node: string;
  readonly label: string;
  readonly about: string;
  readonly counts?: {
    readonly commands?: number;
    readonly queries?: number;
    readonly events?: number;
    readonly jobs?: number;
    readonly screens?: number;
  };
}

/** Зависимость модуля от модуля: ключи частей */
export interface MapTie {
  readonly from: string;
  readonly to: string;
}

/** Обращения одной части к другой */
export interface MapLink {
  readonly from: string;
  readonly to: string;
  readonly uses: readonly MapUse[];
  /** Хозяин найден по имени модуля, а не назван */
  readonly byName?: boolean;
  /** Экземпляров у хозяина несколько: какой отвечает, не сказано */
  readonly anyInstance?: boolean;
}

export interface MapUse {
  /** `id` операции или события без корня приложения */
  readonly op: string;
  readonly label: string;
  /** «просит сделать», «спрашивает», «слушает событие», «читает для агента» */
  readonly how: string;
  readonly by: MapCaller[];
}

export interface MapCaller {
  readonly label: string;
  readonly word: string;
}
