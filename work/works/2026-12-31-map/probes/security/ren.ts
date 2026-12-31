import {mkdtemp,rename,writeFile,mkdir,stat,symlink,readdir,rm} from 'node:fs/promises';import {join} from 'node:path';
const B=await mkdtemp('/tmp/claude-1000/s/897866899956/scratchpad/security/fs/r-');
const mk=async()=>{const t=await mkdtemp(join(B,'.t-'));await writeFile(join(t,'index.html'),'x');return t};
const go=async(n:string,out:string)=>{const t=await mk();try{await rename(t,out);console.log(n,'ok','права',((await stat(out)).mode&0o777).toString(8))}catch(e:any){console.log(n,e.code)}};
await go('нет каталога',join(B,'a'));await mkdir(join(B,'b'));await go('пустой',join(B,'b'));await go('непустой',join(B,'a'));
await mkdir(join(B,'real'));await symlink(join(B,'real'),join(B,'ln'));await go('ссылка на пустой',join(B,'ln'));await symlink(join(B,'nope'),join(B,'dang'));await go('битая ссылка',join(B,'dang'));
await go('нет родителя',join(B,'x/y'));process.chdir(join(B,'real'));await go('точка','.');await writeFile(join(B,'f'),'');await go('файл',join(B,'f'));
await rm(B,{recursive:true});
