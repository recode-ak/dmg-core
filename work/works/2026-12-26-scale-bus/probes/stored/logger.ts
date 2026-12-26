// Ревью Ф3б: логгер бросил, пока put ждёт очереди, — процесс кончается кодом 1.
// Запуск: REPO=<клон> bun logger.ts
const { StoredOutbox } = await import(process.env.REPO+'/src/app/feed/stored-outbox.ts');
const kit = await import(process.env.REPO+'/src/app/sqlite/sqlite-store.test-kit.ts');
const b=new StoredOutbox({store:{modules:[kit.ShopModuleDef],outgoing:{modules:[],routes:[]},commit:async()=>{throw new Error('занят')}},next:{put:()=>Bun.sleep(200)},logger:{error(){throw new Error('логгер')}} as any});
const all=[b.put([]),b.put([kit.envelope(1)])].map(p=>p.catch(()=>{})); await Promise.all(all); console.log('жив');
