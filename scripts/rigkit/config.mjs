import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const json = file => JSON.parse(readFileSync(file,'utf8'));
const groups = new Set(['hair','head','body','cloth','accessory','face']);
const names = ['headPivot','neckPivot','eyeLCenter','eyeRCenter','mouthCenter'];

function check(ok, field) {
  if (!ok) throw Error('配置无效: ' + field);
}
function tuple(value, size, valid=Number.isFinite) {
  return Array.isArray(value) && value.length === size && value.every(valid);
}
const positive = n => Number.isInteger(n) && n > 0;
const ident = s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(s);
const text = value => typeof value === 'string' && value.trim().length > 0;
function checkRect(box, field) {
  check(tuple(box,4) && box[2] > 0 && box[3] > 0, field);
}

function checkArms(arms, dir) {
  arms.rig = json(resolve(dir,arms.rig));
  check(tuple(arms.mesh ?? [18,38],2,positive), 'arms.mesh');
  check(Number.isInteger(arms.padding ?? 2) && (arms.padding ?? 2) >= 0, 'arms.padding');
  for (const item of arms.splits ?? []) {
    check(['R','L'].includes(item.side) && tuple(arms.rig.rest?.[item.side]?.elbow,2), 'arms.splits.elbow');
    check(item.upperRadius > 0 && item.lowerRadius > 0 && Number.isFinite(item.upperZ) && Number.isFinite(item.lowerZ), 'arms.splits');
  }
  for (const p of arms.poses ?? []) {
    check(ident(p.name) && ['R','L'].includes(p.side) && text(p.label) && text(arms.sheets?.[p.name]), 'arms.poses');
    check(tuple(p.origin,2) && Number.isFinite(p.scale) && p.scale>0 && Number.isFinite(p.zIndex), 'arms.poses.'+p.name);
    check(tuple(arms.rig.sprites?.[p.name]?.[p.side]?.elbow,2), 'arms.sprites.'+p.name);
    if (p.seam) {
      const s = arms.seams?.[p.seam];
      check(s && ['x','y'].includes(s.axis) && tuple(s.offset,2) && s.factor>0 && Number.isFinite(s.bias)
        && s.points.length>=2 && s.points.every((a,i) => tuple(a,2) && (!i || a[0]>s.points[i-1][0])), 'arms.seams.'+p.seam);
    }
  }
}

export function readConfig(file, stage) {
  const dir = dirname(resolve(file));
  const c = json(file);
  check(typeof c.id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.id), 'id');
  check(text(c.name),'name');
  check(tuple(c.canvas,2,positive),'canvas');
  c.processing ??= c.canvas;
  check(tuple(c.processing,2,positive),'processing');
  const scale = c.processing[0]/c.canvas[0];
  check(c.processing[0]*c.canvas[1] === c.processing[1]*c.canvas[0], 'processing 和 canvas 比例不同');
  c.padding ??= 6;
  check(Number.isInteger(c.padding) && c.padding>=0, 'padding');
  check(Array.isArray(c.parts) && c.parts.length>0,'parts');

  if (stage !== 'import') {
    const sourceFile = typeof c.sources === 'string' ? resolve(dir,c.sources) : null;
    if (sourceFile) c.sources = json(sourceFile);
    check(c.sources && typeof c.sources === 'object','sources');
    for (const [key,ref] of Object.entries(c.sources)) {
      check(text(ref.file),'sources.'+key+'.file');
      ref.file = resolve(sourceFile ? dirname(sourceFile) : dir,ref.file);
      if (ref.box) checkRect(ref.box,'sources.'+key+'.box');
    }
    if (c.reference || c.offline) check(Object.hasOwn(c.sources,c.reference) && !c.sources[c.reference].box,'reference');
  }

  const ids = new Set(), roles = new Set();
  for (const p of c.parts) {
    p.role ??= p.id;
    check(ident(p.id) && !ids.has(p.id.toLowerCase()),'id 重复或非法 '+p.id);
    check(ident(p.role) && !roles.has(p.role),'role 重复或非法 '+p.role);
    ids.add(p.id.toLowerCase()); roles.add(p.role);
    check(groups.has(p.group) && tuple(p.pivot,2) && tuple(p.mesh ?? [10,10],2,positive),p.id+' 的 group、pivot 或 mesh');
    if (stage !== 'import') check(Object.hasOwn(c.sources,p.source),p.id+' 来源 '+p.source);
    if (p.tint) {
      checkRect(p.tint.box,p.id+'.tint.box');
      check(tuple(p.tint.rgba,4),p.id+'.tint.rgba');
    }
    if (p.feather) {
      checkRect(p.feather.box,p.id+'.feather.box');
      check(tuple(p.feather.ramp,4,n=>Number.isFinite(n) && n>0),p.id+'.feather.ramp');
    }
    for (const effect of [p.underpaint,p.radialFade].filter(Boolean)) {
      check(tuple(effect.center,2) && tuple(effect.radius,2,n=>Number.isFinite(n) && n>0)
        && Number.isFinite(effect.strength),p.id+' 渐变参数');
    }
    if (p.underpaint) check(p.cut,p.id+' 补底范围');
  }
  for (const p of c.parts) {
    if (p.mask) check(p.mask!==p.id && c.parts.some(q => q.id===p.mask),p.id+' 遮罩 '+p.mask);
  }
  if (stage !== 'extract') {
    check(text(c.version),'version');
    for (const key of names) check(tuple(c.anchors?.[key],2),key);
    check(text(c.pack?.license),'pack.license');
    if (c.mouth) {
      const m = c.mouth;
      const targets = new Set([m.opening,m.teeth,m.tongue]);
      check(targets.size===3 && c.parts.filter(p=>targets.has(p.id)).length===3,'mouth 部件');
      checkRect(m.bounds,'mouth.bounds');
      check(tuple(m.fill,3) && Number.isFinite(m.minAlpha) && [m.enamel,m.flesh].every(b =>
        b && [b.top,b.bottom,b.curve,b.minGreen].every(Number.isFinite)), 'mouth 分色参数');
    }
    if (c.arms) checkArms(c.arms,dir);
  }
  return {...c, dir, scale, base:'characters/'+c.id};
}

export function makePack({id,name,pack,base}, parts) {
  const defaultCopy = {name,studioTitle:name+' Studio',tagline:name,featureHint:name,keywords:name};
  const i18n = pack.i18n ?? {'zh-CN':defaultCopy,en:defaultCopy};
  for (const locale of ['zh-CN','en']) {
    for (const key of Object.keys(defaultCopy)) check(text(i18n[locale]?.[key]),'pack.i18n.'+locale+'.'+key);
  }
  const avatar = pack.avatar ?? {candidates:['parts/'+(parts.find(p=>p.id==='face_base') ?? parts[0]).name+'.png'],badgeStyle:'portrait'};
  const assets = new Set(parts.map(p=>p.src.slice(base.length+3)));
  check(Array.isArray(avatar.candidates) && avatar.candidates.some(file=>assets.has(file)),'pack.avatar.candidates');
  const render = pack.render ?? {bangsShadow:{alpha:0,offsetY:0}};
  check(Number.isFinite(render.bangsShadow?.alpha) && Number.isFinite(render.bangsShadow?.offsetY),'pack.render.bangsShadow');
  check(Number.isFinite(pack.order ?? 100) && text(pack.accent ?? '#286e70'),'pack.order / accent');
  return {
    schema:1,id,order:pack.order ?? 100,accent:pack.accent ?? '#286e70',
    assetBase:'./'+base,rig:'rig.json',avatar,render,license:pack.license,i18n,
    ...(pack.props ? {props:pack.props} : {})
  };
}
