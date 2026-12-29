import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { runCharacter } from '../scripts/character.mjs';

const scratch = fileURLToPath(new URL('../temp/',import.meta.url));
const read = file => JSON.parse(readFileSync(file,'utf8'));
function setup(t) {
  mkdirSync(scratch,{recursive:true});
  const root = mkdtempSync(join(scratch,'character-test-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(root,'src/characters'),{recursive:true});
  const file = join(root,'原画','character.json');
  mkdirSync(dirname(file));
  const config = {
    id:'plum-2',name:'梅',version:'1.0.0',canvas:[32,24],processing:[48,36],padding:0,
    pack:{license:'Private test'},
    anchors:{headPivot:[16,12],neckPivot:[16,15],eyeLCenter:[20,9],eyeRCenter:[12,9],mouthCenter:[16,11]},
    sources:{art:{file:'art.png'},detail:{file:'detail.png',box:[6,4,8,8]}},
    parts:[
      {id:'base',role:'face_base',label:'面皮',group:'head',source:'art',pivot:[15,11],cut:[2,2,26,18]},
      {id:'spot',role:'nose',label:'鼻',group:'face',source:'detail',pivot:[10,8],mask:'base'}
    ]
  };
  for (const [name,width,height] of [['art',48,36],['detail',12,12]]) {
    const png = new PNG({width,height});
    for (let y=1;y<height-1;y++) for(let x=1;x<width-1;x++) png.data.set([74,97,120,255],4*(x+width*y));
    writeFileSync(join(dirname(file),name+'.png'),PNG.sync.write(png));
  }
  function run(stage,...flags) {
    writeFileSync(file,JSON.stringify(config));
    return runCharacter([stage,file,...flags],{root});
  }
  return {root,file,config,run};
}

test('a 3:2 processing scale, two source sizes, rectangle, Unicode paths and a renamed mask',async t=>{
  const {run,root}=setup(t);
  const stage=await run('extract');
  const modelDir=join(stage.work,'model');
  const model=read(join(modelDir,'rig.json'));
  assert.deepEqual(model.parts[0].bounds,[3,3,39,27]);
  assert.deepEqual(model.parts[1].bounds,[10,7,10,10]);
  assert.equal(existsSync(join(modelDir,'rig.js')),false);
  const out=await run('import','--model',modelDir);
  const rig=read(join(out.work,'public/characters/plum-2/rig.json'));
  assert.equal(rig.parts.length,2);
  assert.deepEqual(rig.parts[0].bounds,{x:2,y:2,w:26,h:18});
  assert.equal(rig.parts[1].src,'./characters/plum-2/parts/spot.png');
  assert.equal(rig.parts[1].clipBy,'face_base');
  assert.deepEqual(rig.parts[0].pivot,[15,11]);
  assert.deepEqual(rig.eyeRCenter,[12,9]);
  assert.equal(existsSync(join(root,'public/characters/plum-2')),false);
});

test('invalid input never installs a partial package or writes through a source ID',async t=>{
  const {run,root,config}=setup(t);
  const original=structuredClone(config);
  for(const [change,why] of [
    [c=>c.id='../other',/id/],
    [c=>c.parts[1].role='face_base',/role/],
    [c=>c.parts[1].id='BASE',/id/],
    [c=>c.parts[1].mask='missing',/遮罩/],
    [c=>c.parts[1].source='lost',/来源/],
    [c=>c.sources.art.file='missing.png',/missing.png/],
    [c=>c.sources.detail.box=[30,1,6,6],/超出画布/],
    [c=>c.parts[0].cut=[46,46,2,2],/空部件/]
  ]) {
    Object.assign(config,structuredClone(original));
    change(config);
    await assert.rejects(run('build','--install'),why);
    assert.equal(existsSync(join(root,'public')),false);
  }
});

test('separate packages, protected refresh, backup and preservation of custom motions',async t=>{
  const {run,root,config}=setup(t);
  const first=await run('build','--install');
  const dir=join(root,'public/characters/plum-2'), registry=join(root,'src/characters/plum-2');
  const old=readFileSync(join(dir,'rig.json'));
  const motion=join(registry,'motions.ts');
  writeFileSync(motion,'export default [];');
  await assert.rejects(run('build','--out',first.work),/隔离/);
  await assert.rejects(run('build','--install'),/--replace/);
  await assert.rejects(run('build','--install','--replace','other'),/ID/);
  config.id='apricot';
  await run('build','--install');
  assert.deepEqual(readFileSync(join(dir,'rig.json')),old);
  config.id='plum-2';
  config.parts[0].pivot=[9,7];
  const result=await run('build','--install','--replace',config.id);
  assert.deepEqual(readFileSync(join(result.installed.backup,'public/characters/plum-2/rig.json')),old);
  assert.deepEqual(read(join(dir,'rig.json')).parts[0].pivot,[9,7]);
  assert.equal(readFileSync(motion,'utf8'),'export default [];');
  assert.deepEqual(read(join(root,'public/characters/apricot/rig.json')).parts[0].pivot,[15,11]);
  const again=await run('build','--install','--replace',config.id);
  assert.equal(again.installed.unchanged,true);
  writeFileSync(join(dir,'keep.txt'),'unrelated');
  await assert.rejects(run('build','--install','--replace',config.id),/未托管/);
  assert.equal(readFileSync(join(dir,'keep.txt'),'utf8'),'unrelated');
});

test('import refuses to point a different model at a registered character',async t=>{
  const {run,root}=setup(t);
  const {work}=await run('build','--install');
  const modelDir=join(work,'model'), file=join(modelDir,'rig.json');
  const rig=read(file);
  rig.name='另一个角色';
  writeFileSync(file,JSON.stringify(rig));
  await assert.rejects(run('import','--model',modelDir,'--install','--replace','plum-2'),/中间模型/);
  assert.equal(read(join(root,'public/characters/plum-2/rig.json')).modelName,'梅');
});

test('reimport uses edited binding data without changing the cut or requiring raw sources',async t=>{
  const {run,config,file}=setup(t);
  const {work}=await run('extract');
  const modelDir=join(work,'model');
  rmSync(join(dirname(file),'art.png'));
  config.parts[0].pivot=[12,9];
  config.parts[0].mesh=[14,12];
  config.parts[0].role='back_hair';
  const out=await run('import','--model',modelDir);
  const result=join(out.work,'public/characters/plum-2');
  const {parts}=read(join(result,'rig.json'));
  assert.deepEqual(parts[0].pivot,[12,9]);
  assert.deepEqual([parts[0].meshCols,parts[0].meshRows],[14,12]);
  assert.equal(parts[1].clipBy,'back_hair');
  assert.deepEqual(readFileSync(join(result,'parts/base.png')),readFileSync(join(modelDir,'parts/base.png')));
});

test('an opaque full plate needs an explicit cut',async t=>{
  const {run,config,file}=setup(t);
  const image=new PNG({width:48,height:36});
  image.data.fill(255);
  writeFileSync(join(dirname(file),'art.png'),PNG.sync.write(image));
  delete config.parts[0].cut;
  await assert.rejects(run('extract'),/透明区/);
  config.parts[0].cut=[6,6,8,8];
  const {work}=await run('extract');
  assert.deepEqual(read(join(work,'model/rig.json')).parts[0].bounds,[9,9,12,12]);
});
