import type { LaunchOwn } from '../../gen/project-config.types';

/**
 * Где лист назван: файл от корня проекта и готовая строка. `under` —
 * заголовок раздела файла `from`, в конец которого строка встаёт (у
 * дополнений — «Знания проекта»); нет — начало файла, до первого раздела.
 */
export type LaunchLink = {
  readonly from: string;
  readonly under?: string;
  readonly line: string;
};

/**
 * Строка в файле самого листа о другом листе каталога (любого владельца):
 * встаёт в создаваемый файл под заголовком `under` (нет — до первого
 * раздела), когда лист `sheet` у проекта есть, создаётся или объявлен своим.
 */
export type LaunchMention = {
  /** Имя листа каталога, о котором строка */
  readonly sheet: string;
  readonly under?: string;
  readonly line: string;
};

/**
 * Лист каркаса контура — заготовка файла проекта. В `content` и строках
 * `link`, `also`, `mentions` действуют подстановки: `{{name}}` — имя проекта без области,
 * `{{code}}` — код серий, `{{base}}` — пакет ближайшей основы листа,
 * `{{sheet:<имя>}}` — путь ссылки от этого файла до листа каталога там, где он
 * лежит у проекта; в `content` — только на лист своего пункта, лист чужого
 * пункта заготовка называет строкой `mentions`.
 */
export type LaunchSheet = {
  /** Имя листа: kebab, одно на каталог; им лист объявляется в `launch.own` */
  readonly name: string;
  /** Пункт `launch --write` */
  readonly item: string;
  /** Путь файла от корня проекта по умолчанию */
  readonly path: string;
  readonly content: string;
  /** Имя шага листа запуска, на котором лист заполняется */
  readonly step: string;
  /** Нельзя оставить на «позже» */
  readonly required: boolean;
  /** Чем грозит работе отсутствие листа — одной фразой */
  readonly risk: string;
  /** Где лист должен быть назван: строка «Впиши», если файл есть и не называет */
  readonly link?: LaunchLink;
  /** Где лист назван ещё: строка встаёт только в создаваемый файл */
  readonly also?: readonly LaunchLink[];
  /** Строки этого файла о других листах: после строк `link` и `also`, по списку */
  readonly mentions?: readonly LaunchMention[];
};

/** Листы одного владельца: ядра или пакета-поставщика */
export type LaunchOwned = {
  readonly owner: string;
  readonly sheets: readonly LaunchSheet[];
};

/** Пакет ближайшей основы листа по его пути от `docs/product/` */
export type LaunchBase = (path: string) => string;

/** Из чего собирается каталог листов проекта */
export type LaunchCatalogOptions = {
  /** Имя проекта, как в `package.json` (область снимается) */
  readonly name: string;
  /** Листы по владельцам, в порядке каталога: ядро, затем поставщики */
  readonly owned: readonly LaunchOwned[];
  /** Свои листы продукта (`launch.own`); нет — все по умолчанию */
  readonly own?: readonly LaunchOwn[];
  /** Нет — основа всех заготовок-дополнений в ядре */
  readonly base?: LaunchBase;
};

/**
 * Лист каталога у проекта: `path` — где лист лежит (свой путь из `launch.own`
 * или по умолчанию), `content`, `link`, `also` и `mentions` — с выполненными
 * подстановками, `from` — там, где лежит лист-оглавление.
 */
export type LaunchEntry = LaunchSheet & {
  /** Объявлен в `launch.own` */
  readonly own: boolean;
};

/**
 * Настройка проекта, которую каркас `init` пишет в новый проект, а `launch`
 * у существующего печатает строкой «Впиши». `key` — путь ключа через точку
 * в JSON файла `file`.
 */
export type LaunchSetting = {
  readonly file: string;
  readonly key: string;
  /** Значение нового проекта; при `steps` — шаги внутри команды `key` */
  readonly value: string | readonly string[];
  /**
   * Задана, когда команда `key` называет каждый шаг `value` (шаги гейта);
   * нет поля — когда ключ есть.
   */
  readonly steps?: true;
  /** Имя шага листа запуска */
  readonly step: string;
  /** Чем грозит работе отсутствие настройки — одной фразой */
  readonly risk: string;
};
