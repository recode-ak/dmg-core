import { Database, SQLiteError } from 'bun:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Lock } from '../uow/lock';

/** Сколько ждать занятый файл — меньше клиентских 3 с. */
const BUSY_TIMEOUT_MS = 2000;

/**
 * Пауза между попытками — случайная, не больше этой и не растёт: растущая
 * отдаёт замок тому, кто пришёл позже, и ждущий дольше не дожидается вовсе.
 */
const RETRY_MAX_MS = 8;

/**
 * Файл SQLite, общий для нескольких процессов одной машины. Открывается при
 * первом обращении; запросы синхронные, а занятый файл ждём таймером —
 * процесс не стоит. Стёртое затирается и в файле (`secure_delete`); обрывок
 * изредка остаётся до `VACUUM`.
 */
export class SqliteFile {
  private db: Database | undefined;
  /** Записи процесса — по очереди: иначе ожидание меняет их местами. */
  private readonly queue = new Lock();

  /** `prepare` — схема и сверка файла при открытии. */
  constructor(
    readonly path: string,
    private readonly prepare: (db: Database) => void,
  ) {}

  /** Есть что читать: файл на диске или база в памяти. */
  exists(): boolean {
    return this.path === ':memory:' || existsSync(this.path);
  }

  /** Одна попытка: транзакция над открытым файлом. */
  transaction<T>(begin: string, body: (db: Database) => T): T {
    return inTransaction(this.open(), begin, body);
  }

  /** Повторяет попытку, пока файл занят; срок — от вызова. */
  patiently<T>(attempt: () => T): Promise<T> {
    return retry(performance.now() + BUSY_TIMEOUT_MS, attempt);
  }

  /** То же после прежних вызовов; ожидание в очереди входит в срок. */
  inTurn<T>(attempt: () => T): Promise<T> {
    const deadline = performance.now() + BUSY_TIMEOUT_MS;
    return this.queue.run(() => retry(deadline, attempt));
  }

  /** Сбой открытия не запоминается: следующий вызов открывает заново. */
  private open(): Database {
    if (this.db !== undefined) return this.db;
    mkdirSync(dirname(this.path), { recursive: true });
    const db = new Database(this.path, { create: true });
    try {
      db.run('PRAGMA busy_timeout = 0');
      db.run('PRAGMA secure_delete = ON');
      this.prepare(db);
    } catch (error) {
      db.close();
      throw error;
    }
    this.db = db;
    return db;
  }
}

/** `body` в транзакции; исключение — `ROLLBACK` и наружу как есть. */
export function inTransaction<T>(
  db: Database,
  begin: string,
  body: (db: Database) => T,
): T {
  db.run(begin);
  try {
    const result = body(db);
    db.run('COMMIT');
    return result;
  } catch (error) {
    if (db.inTransaction) db.run('ROLLBACK');
    throw error;
  }
}

async function retry<T>(deadline: number, attempt: () => T): Promise<T> {
  for (;;) {
    try {
      return attempt();
    } catch (error) {
      if (!isBusy(error) || performance.now() >= deadline) throw error;
    }
    await Bun.sleep(1 + Math.random() * (RETRY_MAX_MS - 1));
  }
}

/** Файл держит другой процесс: попытку можно повторить. */
export function isBusy(error: unknown): boolean {
  return (
    error instanceof SQLiteError &&
    error.code?.startsWith('SQLITE_BUSY') === true
  );
}
