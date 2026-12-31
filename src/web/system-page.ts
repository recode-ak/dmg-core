import { join } from 'node:path';
import type { SystemMap } from '../system/system-map.types';
import { PageFile } from './page-file';

/**
 * Страница карты сервера одним HTML-файлом; шрифты и общие стили — те же, что
 * у страницы графа.
 * @see src/web/system-page.test.ts
 */
export class SystemPage {
  constructor(private readonly map: SystemMap) {}

  async html(): Promise<string> {
    const client = join(import.meta.dir, 'client');
    return new PageFile({
      page: join(client, 'system', 'page.html'),
      styles: [join(client, 'style.css'), join(client, 'system', 'system.css')],
      entry: join(client, 'system', 'main.ts'),
      dataId: 'system',
    }).html(this.map);
  }
}
