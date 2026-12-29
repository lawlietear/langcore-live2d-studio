import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve, dirname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readConfig } from './rigkit/config.mjs';
import { extractModel } from './rigkit/layers.mjs';
import { importModel } from './rigkit/import-model.mjs';
import { installOffline, installPack } from './rigkit/publish.mjs';

const studio = fileURLToPath(new URL('../',import.meta.url));
const usage = `npm run character -- build   <character.json> [--out NEW_DIR] [--install [--replace ID]]
npm run character -- extract <character.json> [--out NEW_DIR]
npm run character -- import  <character.json> --model MODEL_DIR [--out NEW_DIR] [--install [--replace ID]]

build 从源图拆层、裁片，生成中间模型和 LangCore 角色包。
extract 仅生成中间模型，import 仅从已有中间模型导入。
默认在 temp/characters 下新建目录，不修改工作台。--out 指定一个尚不存在的目录。
--install 注册新角色。已有包需另写 --replace 和相同 ID，变更前自动备份。`;

export async function runCharacter(args, {root=studio, offlineTarget=false}={}) {
  const {values,positionals} = parseArgs({args,allowPositionals:true,options:{
    out:{type:'string'}, model:{type:'string'}, install:{type:'boolean'},
    replace:{type:'string'}, help:{type:'boolean',short:'h'}
  }});
  if (values.help) { console.log(usage); return; }
  const [stage,file] = positionals;
  if (positionals.length!==2 || !['extract','import','build'].includes(stage)
    || (stage==='import')!==Boolean(values.model) || (stage==='extract' && values.install)
    || (values.replace!==undefined && !values.install)) throw Error(usage);

  const config = readConfig(file,stage);
  if (values.replace!==undefined && values.replace!==config.id) throw Error('替换 ID 与配置不符');
  let work;
  if (values.out) {
    work = resolve(values.out);
    if (existsSync(work) || ['public','src'].some(d=>work.startsWith(resolve(root,d)+sep))) {
      throw Error('--out 必须是尚未创建的隔离目录，不能放入 public 或 src');
    }
    mkdirSync(dirname(work),{recursive:true});
    mkdirSync(work);
  } else {
    const base = join(root,'temp','characters');
    mkdirSync(base,{recursive:true});
    work = mkdtempSync(join(base,config.id+'-'));
  }
  try {
    const modelDir = values.model ? resolve(values.model) : join(work,'model');
    if (stage!=='import') await extractModel(config,modelDir);
    const rig = stage!=='extract' ? importModel(config,modelDir,work) : null;
    const result = {id:config.id, work, layers:config.parts.length};
    if (rig) {
      result.parts = rig.parts.length;
      result.masks = rig.parts.filter(p=>p.clipBy).length;
    }
    if (values.install) result.installed = installPack(root,config,work,values.replace);
    if (offlineTarget) result.offline = installOffline(config,work);
    return result;
  } catch (error) {
    rmSync(work,{recursive:true,force:true});
    throw error;
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runCharacter(process.argv.slice(2));
    if (result) console.log(JSON.stringify(result,null,2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
