import { startClient } from './start-client';

// Точка входа страницы: единственное место, где читаются окно, документ и
// адрес. `/_socket` — адрес сокета у `page-server.ts`.

const scheme = location.protocol === 'https:' ? 'wss' : 'ws';

void startClient({
  browser: window,
  root: document.body,
  origin: location.origin,
  connect: () => new WebSocket(`${scheme}://${location.host}/_socket`),
  reload: () => location.reload(),
  log: (text) => console.error(text),
});
