import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { alphaBounds, detectFakeCheckerboard, hasNativeAlpha } from './index.mjs';

const sharp = createRequire(import.meta.url)(process.env.RIG_SHARP || 'sharp');

// A cut is either the whole sheet, a rectangle, or an even-odd path in model units.
function pathFor(cut) {
  if (Array.isArray(cut)) {
    const [x, y, w, h] = cut;
    if (cut.length !== 4 || !cut.every(Number.isFinite) || w <= 0 || h <= 0) throw Error('无效矩形裁框');
    return `M${x} ${y}h${w}v${h}h-${w}Z`;
  }
  if (typeof cut !== 'string' || !/^[Mm][MmLlHhVvCcSsQqTtAaZz\d.,+eE\s-]+$/.test(cut)) {
    throw Error('裁切轮廓应为 SVG 路径数据或 [x,y,w,h]');
  }
  return cut;
}

async function stencil(cut, underpaint, canvas, frame) {
  let fill = 'white', defs = '';
  if (underpaint) {
    const { colors, middle } = underpaint;
    if (colors.length !== 3 || !colors.every(c => /^#[\da-f]{6}$/i.test(c)) || !(middle > 0 && middle < 1)) {
      throw Error('补底渐变需要三个颜色和中间位置');
    }
    defs = `<defs><linearGradient id="w" x2="0" y2="1"><stop stop-color="${colors[0]}"/><stop offset="${Number(middle)}" stop-color="${colors[1]}"/><stop offset="1" stop-color="${colors[2]}"/></linearGradient></defs>`;
    fill = 'url(#w)';
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width}" height="${frame.height}" viewBox="0 0 ${canvas[0]} ${canvas[1]}">${defs}<path fill-rule="evenodd" fill="${fill}" d="${pathFor(cut)}"/></svg>`;
  return sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();
}

async function sheet(ref, frame, scale) {
  const image = sharp(ref.file);
  const meta = await image.metadata();
  if (meta.format !== 'png') throw Error('输入应为 PNG: ' + ref.file);
  const { width, height } = frame;
  const [x, y, w, h] = ref.box ? ref.box.map(n => Math.round(n * scale)) : [0, 0, width, height];
  if (!(x >= 0 && y >= 0 && w > 0 && h > 0 && x+w <= width && y+h <= height)) {
    throw Error('回贴框超出画布: ' + ref.file);
  }
  if (!ref.box && Math.abs(meta.width * height - meta.height * width) > Math.max(width, height)) {
    throw Error('整图比例不符，局部图请配置 box: ' + ref.file);
  }
  const raw = await image.resize(w, h, {fit:'fill'}).ensureAlpha().raw().toBuffer();
  if (detectFakeCheckerboard({width:w, height:h, data:raw})) throw Error('发现画入底图的棋盘格: ' + ref.file);
  if (!ref.box) return raw;
  const placed = Buffer.alloc(width * height * 4);
  for (let row = 0; row < h; row++) raw.copy(placed, ((y + row) * width + x) * 4, row*w*4, (row+1)*w*4);
  return placed;
}

function radial(x, y, {center, radius, strength}) {
  return (Math.hypot((x-center[0])/radius[0], (y-center[1])/radius[1]) - 1) * strength;
}

async function cutPart(src, part, config, frame) {
  const { cut, underpaint, radialFade, feather, tint } = part;
  const mask = cut ? await stencil(cut, underpaint, config.canvas, frame) : null;
  const data = Buffer.from(src);
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  const {width, height} = frame;
  const {scale, padding} = config;
  for (let i = 0; i < data.length; i+=4) {
    const a = mask ? mask[i+3] : 255;
    if (a === 0 || (!underpaint && src[i+3] === 0)) {
      pixels[i/4] = 0;
      continue;
    }
    const x = (i/4 % width) / scale, y = Math.floor(i/4 / width) / scale;
    if (underpaint) {
      const t = Math.min(1, Math.max(0, radial(x, y, underpaint)));
      for (let c = 0; c < 3; c++) data[i+c] = Math.round(mask[i+c]*(1-t) + src[i+c]*t);
      data[i+3] = a;
    } else {
      if (feather) {
        const [l,t,w,h] = feather.box, [left,top,right,bottom] = feather.ramp;
        const weight = Math.max(0, Math.min(1, (x-l)/left, (y-t)/top, (l+w-x)/right, (t+h-y)/bottom));
        data[i+3] = Math.round(data[i+3] * weight);
      }
      if (tint) {
        const [l,t,w,h] = tint.box;
        if (x>=l && x<l+w && y>=t && y<t+h) {
          for (let c = 0; c < 4; c++) data[i+c] = Math.min(255, Math.round(data[i+c] * tint.rgba[c]));
        }
      }
      data[i+3] = Math.round(data[i+3]*a/255);
      if (radialFade) data[i+3] *= Math.max(0, Math.min(1, -radial(x, y, radialFade)));
    }
    if (data[i+3] < 4) pixels[i/4] = 0;
  }
  const b = alphaBounds({width, height, data}, 3);
  if (!b) throw Error('空部件 ' + part.id);
  if (!cut && !hasNativeAlpha({width,height,data},{minTransparentRatio:1/(width*height)})) {
    throw Error('整幅部件缺少透明区，请检查原图或指定 cut: '+part.id);
  }
  const x = Math.max(0,b.minX-padding), y = Math.max(0,b.minY-padding);
  const w = Math.min(width,b.maxX+padding+1)-x, h = Math.min(height,b.maxY+padding+1)-y;
  const png = await sharp(data, {raw:frame}).extract({left:x,top:y,width:w,height:h}).png().toBuffer();
  return {png, bounds:[x,y,w,h]};
}

// Keep each source at processing resolution only until its last cut.
export async function extractModel(config, dest) {
  const { name, processing:[width,height], scale, parts, sources } = config;
  const frame = {width, height, channels:4};
  const sheets = new Map();
  const last = new Map(parts.map((p,i) => [p.source,i]));
  const model = {name, width, height, parts:[]};
  mkdirSync(join(dest,'parts'), {recursive:true});
  for (const [zIndex, part] of parts.entries()) {
    const {id, label, group, source, pivot, mesh, motion, mask, eye, side, bias, parallax} = part;
    const ref = sources[source];
    if (!sheets.has(source)) sheets.set(source, await sheet(ref, frame, scale));
    const {png, bounds} = await cutPart(sheets.get(source), part, config, frame);
    if (last.get(source) === zIndex) sheets.delete(source);
    const src = 'parts/' + id + '.png';
    writeFileSync(join(dest,src), png);
    model.parts.push({
      id, label:label ?? id, group, zIndex, src,
      source:part.origin ?? ref.origin ?? source,
      bounds, pivot:pivot.map(n => n*scale), mesh:mesh ?? [10,10],
      motion:motion ?? group, mask, side, eye, bias, parallax
    });
  }
  writeFileSync(join(dest,'rig.json'),JSON.stringify(model,null,2)+'\n');
  if (config.reference) {
    const file = sources[config.reference].file;
    const meta = await sharp(file).metadata();
    const target = join(dest,'reference.png');
    if (meta.width === width && meta.height === height && meta.format === 'png') copyFileSync(file, target);
    else await sharp(file).resize(width,height,{fit:'fill'}).png().toFile(target);
  }
  if (config.offline) {
    const paths = ['reference.png', ...model.parts.map(p => p.src)];
    const bitmaps = Object.fromEntries(paths.map(file => ['model/'+file,readFileSync(join(dest,file),'base64')]));
    writeFileSync(join(dest,'rig.js'),'const rig = '+JSON.stringify(model)+';\nconst bitmaps = '+JSON.stringify(bitmaps)+';\n');
  }
}
