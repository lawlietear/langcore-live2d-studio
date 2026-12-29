import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { json } from './config.mjs';

function sameFiles(a,b) {
  if (!existsSync(b) || lstatSync(b).isSymbolicLink()) return false;
  if (!lstatSync(a).isDirectory()) {
    return a.endsWith('.json') ? isDeepStrictEqual(json(a),json(b)) : readFileSync(a).equals(readFileSync(b));
  }
  const entries = readdirSync(a);
  return entries.length === readdirSync(b).length && entries.every(n=>sameFiles(join(a,n),join(b,n)));
}

// Back up the last bundle before switching any output. Leave hand-authored
// motion files in place. Only clean up the transaction's own temporary trees.
function commit(config, parent, changes, backups) {
  if (changes.every(([src,target])=>sameFiles(src,target))) return {unchanged:true};
  let backup;
  if (backups.length) {
    const versions = join(config.dir,'版本');
    mkdirSync(versions,{recursive:true});
    backup = mkdtempSync(join(versions,config.id+'-'+new Date().toISOString().replaceAll(':','-')+'-'));
    for (const [file,rel] of backups) cpSync(file,join(backup,rel),{recursive:true});
  }
  mkdirSync(join(parent,'temp'),{recursive:true});
  const tmp = mkdtempSync(join(parent,'temp','transaction-'));
  const undo = [];
  let safeToClean = true;
  try {
    for (const [i,[src,target]] of changes.entries()) {
      const next = join(tmp,'next-'+i), old = join(tmp,'old-'+i);
      cpSync(src,next,{recursive:true});
      mkdirSync(dirname(target),{recursive:true});
      if (existsSync(target)) renameSync(target,old);
      undo.unshift({old,target});
      renameSync(next,target);
    }
  } catch (error) {
    safeToClean = false;
    for (const [i,{old,target}] of undo.entries()) {
      if (existsSync(target)) renameSync(target,join(tmp,'failed-'+i));
      if (existsSync(old)) renameSync(old,target);
    }
    safeToClean = true;
    throw error;
  } finally {
    if (safeToClean) rmSync(tmp,{recursive:true,force:true});
  }
  return {backup};
}

export function installPack(root, config, work, replace) {
  const {id,base} = config;
  const src = join(root,'src',base), dest = join(root,'public',base);
  const pack = join(src,'pack.json');
  const existing = existsSync(src) || existsSync(dest);
  const backups = [];
  if (replace && replace !== id) throw Error('替换 ID 与配置不符');
  for (const dir of readdirSync(join(root,'src','characters'),{withFileTypes:true})) {
    if (!dir.isDirectory() || dir.name===id) continue;
    const path = join(root,'src','characters',dir.name,'pack.json');
    if (existsSync(path) && json(path).id===id) throw Error('其他角色目录已注册 '+id);
  }
  if (existing) {
    if (replace!==id) throw Error('目标已存在，更新需要 --replace '+id);
    if (!existsSync(pack) || !existsSync(join(dest,'rig.json')) ||
        [src,dest,pack].some(file=>lstatSync(file).isSymbolicLink())) throw Error('拒绝覆盖不完整或链接的角色目录');
    const old = json(pack);
    if (old.id!==id || old.assetBase!=='./'+base || old.rig!=='rig.json') throw Error('旧包 ID 或资源目录不匹配');
    const owned = new Set(json(join(dest,'rig.json')).parts.map(p=>p.src));
    for (const file of readdirSync(dest,{recursive:true})) {
      if (file!=='parts' && file!=='rig.json' && !owned.has('./'+base+'/'+file.replaceAll('\\','/'))) {
        throw Error('已有包包含未托管文件，保留原目录: '+file);
      }
    }
    backups.push([dest,'public/'+base],[src,'src/'+base]);
  }
  const registration = join(work,'src',base);
  return commit(config,root,[
    [join(work,'public',base),dest],
    existing ? [join(registration,'pack.json'),pack] : [registration,src]
  ],backups);
}

export function installOffline(config,work) {
  const dest = join(config.dir,'model');
  const existing = existsSync(dest);
  if (existing && (lstatSync(dest).isSymbolicLink() || json(join(dest,'rig.json')).name !== config.name)) {
    throw Error('旧离线模型与当前角色不匹配');
  }
  if (existing) {
    const owned = new Set(['parts','rig.json','rig.js','reference.png',
      ...json(join(dest,'rig.json')).parts.map(p=>p.src)]);
    for (const file of readdirSync(dest,{recursive:true})) {
      if (!owned.has(file.replaceAll('\\','/'))) throw Error('保留离线模型中的未托管文件: '+file);
    }
  }
  return commit(config,config.dir,[[join(work,'model'),dest]],existing ? [[dest,'model']] : []);
}
