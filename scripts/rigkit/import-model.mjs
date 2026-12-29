import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { alphaBounds, detectFakeCheckerboard } from './index.mjs';
import { json, makePack } from './config.mjs';
import { addPoses } from './poses.mjs';

function splitMouth(bytes, m) {
  // Sample all three textures from one UV rectangle. Suppress the original
  // tooth/tongue pixels so that the animated overlays never double them.
  const cavity = PNG.sync.read(bytes);
  const {width, height, data} = cavity;
  const teeth = new PNG({width,height}), tongue = new PNG({width,height});
  for (let y=0; y<height; y++) {
    for (let x=0; x<width; x++) {
      const i = (y*width+x)*4;
      if (data[i+3]<m.minAlpha) continue;
      const u = (x+.5)/width*2-1, v = (y+.5)/height;
      const {enamel, flesh} = m;
      const tooth = v>enamel.top && v<enamel.bottom-enamel.curve*u*u && data[i+1]>enamel.minGreen;
      const pink = v>=flesh.top && v<flesh.bottom-flesh.curve*u*u && data[i+1]>flesh.minGreen;
      if (!tooth && !pink) continue;
      data.copy((tooth ? teeth : tongue).data,i,i,i+4);
      data.set(m.fill,i);
    }
  }
  return new Map([[m.opening,cavity],[m.teeth,teeth],[m.tongue,tongue]]);
}

export function importModel(config, modelDir, work) {
  const {id, name, version, canvas, processing, scale, base, anchors, mouth} = config;
  const model = json(join(modelDir,'rig.json'));
  if (model.name!==name || model.width!==processing[0] || model.height!==processing[1]
    || model.parts.length!==config.parts.length) {
    throw Error('中间模型的名称、尺寸或部件数与配置不符');
  }
  const dest = join(work,'public',base);
  const registry = join(work,'src',base);
  mkdirSync(join(dest,'parts'),{recursive:true});
  mkdirSync(registry,{recursive:true});
  const roles = new Map(config.parts.map(p=>[p.id,p.role]));
  const split = mouth ? splitMouth(readFileSync(join(modelDir,'parts',mouth.opening+'.png')),mouth) : new Map();
  const parts = model.parts.map((p,i) => {
    const spec = config.parts[i];
    if (p.id!==spec.id || p.src!=='parts/'+spec.id+'.png'
      || !Number.isFinite(p.zIndex) || p.bounds?.length!==4 || !p.bounds.every(Number.isFinite)) {
      throw Error('中间模型部件与配置不符: '+spec.id);
    }
    // Original pixel bounds belong to the cut. Binding edits don't need a re-cut.
    const [meshCols,meshRows] = spec.mesh ?? [10,10];
    const [x,y,w,h] = split.has(p.id) ? mouth.bounds : p.bounds.map(n=>n/scale);
    const bytes = split.has(p.id) ? PNG.sync.write(split.get(p.id)) : readFileSync(join(modelDir,p.src));
    writeFileSync(join(dest,p.src),bytes);
    return {
      id:spec.role, name:p.id, nameZh:spec.label ?? p.id, group:spec.group==='cloth' ? 'body' : spec.group,
      src:'./'+base+'/'+p.src, zIndex:p.zIndex, bounds:{x,y,w,h},
      pivot:spec.pivot, meshCols, meshRows,
      ...(spec.mask ? {clipBy:roles.get(spec.mask)} : {})
    };
  });
  if (config.arms) addPoses(config,parts,modelDir,dest);
  const ids = new Set(parts.map(p => p.id));
  const files = new Set();
  for (const p of parts) {
    const key = p.src.toLowerCase();
    if (files.has(key) || (p.clipBy && !ids.has(p.clipBy))) throw Error('部件重名或遮罩丢失: '+p.id);
    files.add(key);
    const image = PNG.sync.read(readFileSync(join(work,'public',p.src)));
    if (!alphaBounds(image) || detectFakeCheckerboard(image)) throw Error('空图层或假透明: '+p.id);
    if (p.bounds.w<=0 || p.bounds.h<=0 ||
      (!split.has(p.name) && !p.id.includes('_pose_') &&
        (Math.abs(image.width-p.bounds.w*scale)>.001 || Math.abs(image.height-p.bounds.h*scale)>.001))) {
      throw Error('贴图尺寸与边界不符: '+p.id);
    }
  }
  if (ids.size!==parts.length) throw Error('角色存在重复部件 ID');
  const rig = {
    schema:2, modelName:name, version, canvasWidth:canvas[0], canvasHeight:canvas[1],
    headPivot:anchors.headPivot, neckPivot:anchors.neckPivot, eyeLCenter:anchors.eyeLCenter,
    eyeRCenter:anchors.eyeRCenter, mouthCenter:anchors.mouthCenter, parts
  };
  const pack = makePack(config,parts);
  writeFileSync(join(dest,'rig.json'),JSON.stringify(rig,null,2)+'\n');
  writeFileSync(join(registry,'pack.json'),JSON.stringify(pack,null,2)+'\n');
  return rig;
}
