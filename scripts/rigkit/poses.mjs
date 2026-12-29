import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { alphaBounds, clamp } from './index.mjs';

// A drawn seam is a polyline in the measuring image, which may be a
// scaled crop of the atlas. Transform the sample, never the source pixels.
function coverage(pose, seam) {
  return (x, y) => {
    if (x < pose.minX || x > pose.maxX) return 0;
    if (!seam) return 1;
    if (pose.reflectX != null) x = pose.reflectX - x;
    const {axis, offset, factor, points, bias} = seam;
    const u = (x-offset[0])*factor, v = (y-offset[1])*factor;
    const at = axis === 'x' ? u : v;
    const i = points.findIndex(([t]) => t >= at);
    if (i <= 0) return 1;
    const [x0,y0] = points[i-1], [x1,y1] = points[i];
    const edge = y0 + (at-x0)*(y1-y0)/(x1-x0);
    return (axis === 'x' ? v-edge : edge-u) + bias;
  };
}

function combine(parts, scale) {
  const left = Math.min(...parts.map(p => p.bounds.x));
  const top = Math.min(...parts.map(p => p.bounds.y));
  const right = Math.max(...parts.map(p => p.bounds.x+p.bounds.w));
  const bottom = Math.max(...parts.map(p => p.bounds.y+p.bounds.h));
  const pixels = new PNG({width:Math.round((right-left)*scale),height:Math.round((bottom-top)*scale)});
  for (const {image, bounds} of parts) {
    const dx = Math.round((bounds.x-left)*scale), dy = Math.round((bounds.y-top)*scale);
    for (let y=0; y<image.height; y++) {
      for (let x=0; x<image.width; x++) {
        const i = 4*(y*image.width+x), j = 4*((y+dy)*pixels.width+x+dx);
        if (image.data[i+3] > pixels.data[j+3]) image.data.copy(pixels.data,j,i,i+4);
      }
    }
  }
  return {pixels, origin:[left,top]};
}

export function addPoses(config, parts, modelDir, dest) {
  const {arms, scale, base} = config;
  const {rig, splits=[], poses=[], padding:pad=2, mesh=[18,38]} = arms;
  function add(side, kind, label, image, origin, unit, pivot, zIndex, mask) {
    const id = `arm_${side}_pose_${kind}`;
    if (parts.some(p => p.id === id)) throw Error('重复部件 ' + id);
    const {width, height} = image;
    const data = Buffer.from(image.data);
    for (let y=0; y<height; y++) {
      for (let x=0; x<width; x++) {
        const a = 4*(y*width+x)+3;
        if (data[a]) {
          data[a] = Math.round(data[a]*clamp(mask(x,y),0,1));
          if (data[a] < 6) data[a] = 0;
        }
      }
    }
    const b = alphaBounds({width,height,data},5);
    if (!b) throw Error('空姿态 ' + id);
    const w = b.maxX-b.minX+1, h = b.maxY-b.minY+1;
    const layer = new PNG({width:w+2*pad, height:h+2*pad});
    PNG.bitblt({width,height,data},layer,b.minX,b.minY,w,h,pad,pad);
    const file = 'parts/'+id+'.png';
    writeFileSync(join(dest,file),PNG.sync.write(layer));
    parts.push({
      id, name:id, nameZh:(side==='R'?'右臂 · ':'左臂 · ')+label,
      group:'body', src:'./'+base+'/'+file, zIndex,
      bounds:{x:origin[0]+(b.minX-pad)*unit, y:origin[1]+(b.minY-pad)*unit, w:layer.width*unit, h:layer.height*unit},
      pivot, meshCols:mesh[0], meshRows:mesh[1]
    });
  }

  // Use common elbow centres for the resting, transitional and raised layers.
  for (const {side, upperRadius, lowerRadius, upperZ, lowerZ} of splits) {
    const {elbow} = rig.rest[side];
    const [ex,ey] = elbow;
    const layers = ['_hand','','_cuff'].map(suffix => {
      const id = 'arm_'+side+suffix;
      const part = parts.find(p => p.id === id);
      if (!part) throw Error('缺少手臂源部件 ' + id);
      const image = PNG.sync.read(readFileSync(join(modelDir,'parts',part.name+'.png')));
      return {image,bounds:part.bounds};
    });
    const {image, bounds:{x,y}} = layers[1];
    const {pixels, origin} = combine(layers,scale);
    add(side,'upper','上臂',image,[x,y],1/scale,elbow,upperZ,
      (i,j) => y+j/scale < ey ? 1 : upperRadius-Math.hypot(x+i/scale-ex,y+j/scale-ey));
    add(side,'relaxed','屈肘过渡',pixels,origin,1/scale,elbow,lowerZ,
      (i,j) => origin[1]+j/scale > ey ? 1 : lowerRadius-Math.hypot(origin[0]+i/scale-ex,origin[1]+j/scale-ey));
  }
  const sheets = new Map();
  for (const p of poses) {
    const file = resolve(config.dir,arms.sheets[p.name]);
    if (!sheets.has(file)) sheets.set(file,PNG.sync.read(readFileSync(file)));
    add(p.side,p.name,p.label,sheets.get(file),p.origin,p.scale,
      rig.sprites[p.name][p.side].elbow,p.zIndex,coverage(p,p.seam && arms.seams[p.seam]));
  }
}
