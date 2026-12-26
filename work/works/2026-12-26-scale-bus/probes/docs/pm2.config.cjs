// Проба Ф4а: шина под настоящим pm2 (7.x), свой PM2_HOME. Каталог — как у продукта:
// package.json с dmg-core, data/, этот файл. MODE=bun — как в гайде; MODE=interpreter — `interpreter: 'bun'`.
const args = 'feed --data data --port 47651';
module.exports = {
  apps: [
    process.env.MODE === 'interpreter'
      ? { name: 'dmg-feed', script: 'node_modules/dmg-core/src/cli/main.ts', args, interpreter: 'bun', kill_timeout: 5000, max_restarts: 2 }
      : { name: 'dmg-feed', script: 'bun', args: `node_modules/dmg-core/src/cli/main.ts ${args}`, interpreter: 'none', kill_timeout: 5000, max_restarts: 2 },
  ],
};
