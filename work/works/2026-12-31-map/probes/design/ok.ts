import {manifest} from './lib';console.log((await manifest(import.meta.dir+'/server.json')).errors);
