import type {
  LaunchLink,
  LaunchMention,
  LaunchPart,
  LaunchSheet,
} from '../../gen/launch-provider.types';
import type { LaunchOwn } from '../../gen/project-config.types';

/** Листы одного владельца: ядра или пакета-поставщика */
export type LaunchOwned = {
  readonly owner: string;
  readonly sheets: readonly LaunchSheet[];
};

/** Пакет ближайшей основы листа по его пути от каталога дополнений основы */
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

/** Место строки листа у проекта: `file` — где лежит лист `in`, `item` — его пункт */
export type LaunchPlace = LaunchLink & {
  readonly file: string;
  readonly item: string;
  /** Лист `in` объявлен в `launch.own`: его файл не создаётся */
  readonly own: boolean;
};

/**
 * Лист каталога у проекта: `path` — где лист лежит (свой путь из `launch.own`
 * или по умолчанию), `content`, `links` и `mentions` — с выполненными
 * подстановками.
 */
export type LaunchEntry = Omit<LaunchSheet, 'links' | 'mentions' | 'part'> & {
  /** Часть проверки: у шага ядра — часть шага, у своего шага — из листа */
  readonly part: LaunchPart;
  /** Объявлен в `launch.own` */
  readonly own: boolean;
  /** Путь листа по умолчанию — тот, что в каталоге владельца */
  readonly byDefault: string;
  readonly links: readonly LaunchPlace[];
  readonly mentions: readonly LaunchMention[];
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
  /** Имя шага процесса: запуска проекта или описания продукта */
  readonly step: string;
  /** Чем грозит работе отсутствие настройки — одной фразой */
  readonly risk: string;
};
