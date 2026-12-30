import { createServer, connect, type Server, type Socket } from 'node:net';

/** Одно соединение через прокси. */
type Line = {
  readonly client: Socket;
  readonly server: Socket;
  deafUp: boolean;
  deafDown: boolean;
  ws: boolean;
  /** Очередь к браузеру на медленной линии. */
  queue: Buffer[];
  ended: boolean;
};

/**
 * TCP-прокси между Chrome и сервером. `deafen()` — уже открытые соединения
 * глохнут: ни байт, ни закрытия, а сокеты с обеих сторон открыты; новые —
 * обычные. `slow` — байт/с к браузеру на всю линию, соединения по очереди.
 * Сервер сверяет `Origin`, поэтому порт в заголовках подменяется: длина та же.
 */
export class DeafProxy {
  private readonly lines = new Set<Line>();
  private server!: Server;
  private pacer: ReturnType<typeof setInterval> | undefined;
  private rate = 0;
  private credit = 0;
  port = 0;
  /** Сокетов страничного канала открыто всего. */
  sockets = 0;
  /** Время закрытия сокетов канала со стороны браузера. */
  readonly closedAt: number[] = [];
  readonly openedAt: number[] = [];

  static async start(target: number): Promise<DeafProxy> {
    const proxy = new DeafProxy();
    proxy.server = createServer((client) => proxy.accept(client, target));
    await new Promise<void>((resolve) =>
      proxy.server.listen(0, '127.0.0.1', () => resolve()),
    );
    proxy.port = (proxy.server.address() as { port: number }).port;
    if (String(proxy.port).length !== String(target).length) {
      throw new Error('порты разной длины — запусти ещё раз');
    }
    return proxy;
  }

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  private accept(client: Socket, target: number): void {
    const server = connect(target, '127.0.0.1');
    const line: Line = {
      client, server, deafUp: false, deafDown: false, ws: false, queue: [], ended: false,
    };
    this.lines.add(line);
    client.setNoDelay(true);
    server.setNoDelay(true);
    const mine = Buffer.from(`127.0.0.1:${this.port}`);
    const theirs = Buffer.from(`127.0.0.1:${target}`);
    client.on('data', (data) => {
      if (line.deafUp) return;
      if (!line.ws && /^(GET|POST|HEAD) /.test(data.subarray(0, 5).toString('latin1'))) {
        const head = data.toString('latin1');
        if (/upgrade: websocket/i.test(head)) {
          line.ws = true;
          this.sockets += 1;
          this.openedAt.push(Date.now());
        }
        server.write(Buffer.from(head.replaceAll(mine.toString(), theirs.toString()), 'latin1'));
        return;
      }
      server.write(data);
    });
    server.on('data', (data) => {
      if (line.deafDown) return;
      const http = data.subarray(0, 8).toString('latin1') === 'HTTP/1.1';
      const out = http
        ? Buffer.from(data.toString('latin1').replaceAll(theirs.toString(), mine.toString()), 'latin1')
        : data;
      if (this.rate > 0) line.queue.push(out);
      else client.write(out);
    });
    client.on('close', () => {
      if (line.ws) this.closedAt.push(Date.now());
      if (!line.deafUp) {
        server.destroy();
        this.lines.delete(line);
      }
    });
    server.on('close', () => {
      line.ended = true;
      if (!line.deafDown && line.queue.length === 0) {
        client.end();
        this.lines.delete(line);
      }
    });
    client.on('error', () => {});
    server.on('error', () => {});
  }

  /** Оглохнуть: `both` — обе стороны; `down` — теряются только ответы сервера. */
  deafen(way: 'both' | 'down' = 'both'): number {
    for (const line of this.lines) {
      line.deafDown = true;
      if (way === 'both') line.deafUp = true;
    }
    return this.lines.size;
  }

  /** Скорость к браузеру, байт/с; 0 — без предела. */
  slow(rate: number): void {
    this.rate = rate;
    clearInterval(this.pacer);
    if (rate === 0) {
      for (const line of this.lines) {
        for (const part of line.queue.splice(0)) line.client.write(part);
      }
      return;
    }
    this.credit = 0;
    this.pacer = setInterval(() => this.pace(), 50);
  }

  private pace(): void {
    this.credit = Math.min(this.credit + this.rate / 20, this.rate / 10);
    for (;;) {
      const busy = [...this.lines].filter((line) => line.queue.length > 0);
      if (busy.length === 0 || this.credit < 1) return;
      const share = Math.max(1, Math.floor(this.credit / busy.length));
      for (const line of busy) {
        const head = line.queue[0]!;
        const part = head.subarray(0, share);
        line.client.write(part);
        this.credit -= part.length;
        if (part.length === head.length) line.queue.shift();
        else line.queue[0] = head.subarray(part.length);
        if (line.queue.length === 0 && line.ended) line.client.end();
      }
    }
  }

  async stop(): Promise<void> {
    clearInterval(this.pacer);
    for (const line of this.lines) {
      line.client.destroy();
      line.server.destroy();
    }
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}
