/** Состояние проекта, по которому строится план каркаса контура */
export type LaunchProject = {
  /** Текст файла по пути от корня проекта; файла нет — undefined */
  readonly read: (path: string) => string | undefined;
  /** Файлы приложения `scripts/*.graph.ts` от корня проекта */
  readonly graphs: readonly string[];
};

/** Создаваемый файл: путь от корня проекта и текст */
export type LaunchFile = {
  readonly path: string;
  readonly content: string;
};

/**
 * План каркаса контура: `files` — что записать; остальное — строки групп
 * вывода, строка листа — `<имя листа> — <путь>`.
 */
export type LaunchPlanResult = {
  /** Создаваемые файлы в порядке каталога, тексты — со строками листов */
  readonly files: readonly LaunchFile[];
  /** «Будет создан» */
  readonly create: readonly string[];
  /** «Есть — не тронут» */
  readonly exists: readonly string[];
  /** Пути листов группы «Есть — не тронут» */
  readonly kept: readonly string[];
  /** «По-своему»: листы `launch.own` (без файла — с пометкой), якорь планов, неизвестные имена */
  readonly own: readonly string[];
  /** «Впиши»: строки листов в существующие файлы */
  readonly inserts: readonly string[];
  /** «Впиши»: незаданные настройки; у плана названных пунктов — пусто */
  readonly settings: readonly string[];
};
