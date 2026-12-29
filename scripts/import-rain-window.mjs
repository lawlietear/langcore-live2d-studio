// Compatibility entry for the original character. All other IDs use character.mjs.
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { runCharacter } from './character.mjs';

const {positionals,values} = parseArgs({allowPositionals:true,options:{out:{type:'string'}}});
if (positionals.length>1) throw Error('用法: node scripts/import-rain-window.mjs [模型目录] [--out 新目录]');
const dir = fileURLToPath(new URL('../../雨窗自拍_动态立绘/完整模型/',import.meta.url));
const model = positionals[0] ?? join(dir,'model');
const flags = values.out!==undefined ? ['--out',values.out] : ['--install','--replace','rain-window'];
console.log(await runCharacter(['import',join(dir,'character.json'),'--model',model,...flags]));
