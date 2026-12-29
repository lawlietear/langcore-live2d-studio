import { sample, type ArmLayers, type ArmSpace, type ArmTransform, type Gesture, type Point } from '../../engine/motion';
import rig from './arm-rig.json';

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (t: number) => Math.max(0, Math.min(1, t));
const { rest, sprites, tuck, cuff } = rig;
type Sprite = { elbow: number[]; wrist: number[]; mirror?: boolean };

// Map the sleeve's axis from the painted elbow/wrist to the moving joints.
// Only its length foreshortens. Keep the sleeve width and articulate the hand
// separately, blending the two transforms through the cuff.
function forearm(from: number[], to: number[], elbow: Point, wrist: Point, twist: number, foreshorten: number, mirror: boolean): ArmTransform {
  const dx = to[0]-from[0], dy = to[1]-from[1];
  const length = Math.hypot(dx, dy);
  const u = dx/length, v = dy/length;
  const wx = wrist[0]-elbow[0], wy = wrist[1]-elbow[1];
  const reach = Math.hypot(wx, wy);
  const c = wx/reach, s = wy/reach;
  const hc = Math.cos(twist)*c - Math.sin(twist)*s;
  const hs = Math.sin(twist)*c + Math.cos(twist)*s;
  return (x, y, out, i) => {
    const a = (x-from[0])*u + (y-from[1])*v;
    const lateral = (y-from[1])*u - (x-from[0])*v;
    const b = mirror ? -lateral : lateral;
    const d = a < 0 ? a : a * reach/length;
    const hand = clamp((a-length+cuff.lead)/cuff.span);
    const finger = (a-length)*foreshorten;
    out[i] = mix(elbow[0]+c*d-s*b, wrist[0]+hc*finger-hs*b, hand);
    out[i+1] = mix(elbow[1]+s*d+c*b, wrist[1]+hs*finger+hc*b, hand);
  };
}

function bend(layers: ArmLayers, space: ArmSpace, side: 'L'|'R', name: keyof typeof sprites, lift: number,
              sprite: Sprite, goalElbow: Point, goalWrist: Point,
              arc: number, twist = 0) {
  const r = rest[side];
  const shoulder = space.body(r.shoulder[0], r.shoulder[1]);
  const ex = shoulder[0] + r.elbow[0]-r.shoulder[0];
  const ey = shoulder[1] + r.elbow[1]-r.shoulder[1];
  const elbow: Point = [mix(ex,goalElbow[0],lift),mix(ey,goalElbow[1],lift)];
  const turn = Math.sin(Math.PI * lift);
  const wrist: Point = [
    mix(ex+r.wrist[0]-r.elbow[0], goalWrist[0], lift) + arc*turn,
    mix(ey+r.wrist[1]-r.elbow[1], goalWrist[1], lift),
  ];
  const prefix = 'arm_' + side;
  layers[prefix] = layers[prefix+'_cuff'] = layers[prefix+'_hand'] = null;
  const upper: ArmTransform = (x, y, out, i) => {
    const w = clamp((y-r.shoulder[1])/(r.elbow[1]-r.shoulder[1]));
    // Seat the round upper sleeve inside the new fold, without leaving
    // a second hem beyond the elbow when the forearm turns back on itself.
    const fold = clamp((y-r.elbow[1]+tuck.start)/tuck.span) * clamp(lift*tuck.speed);
    out[i] = x + shoulder[0]-r.shoulder[0] + (elbow[0]-ex)*w - (x-r.elbow[0])*tuck.width*fold;
    out[i+1] = y + shoulder[1]-r.shoulder[1] + (elbow[1]-ey)*w - Math.max(0,y-r.elbow[1])*tuck.height*fold;
  };
  layers[prefix+'_shoulder'] = layers[prefix+'_pose_upper'] = upper;
  // Keep the palms open as they pass the belt. Curl the fingers only
  // after both wrists are facing inwards.
  const relaxed = lift < rig[name].switchAt;
  layers[prefix+'_pose_'+(relaxed ? 'relaxed' : name)] = forearm(
    relaxed ? r.elbow : sprite.elbow, relaxed ? r.wrist : sprite.wrist, elbow, wrist,
    relaxed ? 0 : twist*lift, 1 - (relaxed ? rig.relaxedForeshorten : rig[name].foreshorten)*turn**4,
    !relaxed && !!sprite.mirror
  );
}

export function wave(time: number): Gesture {
  const lift = sample([[0,0],[.26,0],[1.02,1],[2.61,1],[3.44,0]], time);
  const swing = sample([[0,0],[.72,0],[1.03,-1],[1.38,1],[1.73,-.94],[2.08,.9],[2.4,-.62],[2.72,.15],[3.24,0]], time);
  return { lift, solve(space, t) {
    const layers: ArmLayers = {};
    const { elbow, elbowSwing, wrist, wristSwing, arc, twist, twistSwing } = rig.wave;
    bend(layers,space,'R','wave',t,sprites.wave.R,
      space.body(elbow[0]+swing*elbowSwing[0],elbow[1]+swing*elbowSwing[1]),
      space.body(wrist[0]+swing*wristSwing[0],wrist[1]+swing*wristSwing[1]),
      arc, twist+twistSwing*swing);
    return layers;
  }};
}

export function heart(time: number): Gesture {
  const lift = sample([[0,0],[.27,0],[1.18,1],[2.82,1],[3.82,0]], time);
  const bounce = sample([[0,0],[1.15,0],[1.46,-14],[1.76,-4],[2,-10],[2.43,-3],[2.83,0]], time);
  return { lift, solve(space, t) {
    const layers: ArmLayers = {};
    // Both arms translate by exactly the same amount at contact, preserving
    // both the index-finger and thumb joins through the double beat.
    const { center, arc, turn, twist } = rig.heart;
    const [cx,cy] = space.body(center[0],center[1]+bounce);
    const move = ([x,y]: number[]): Point => [cx+(x-center[0]),cy+(y-center[1])];
    for (const side of ['R','L'] as const) {
      const sign = side === 'R' ? -1 : 1;
      const sprite = sprites.heart[side];
      // Leave the fingertips apart until the wrists have turned upright.
      bend(layers,space,side,'heart',t,sprite,
        move(sprite.elbow),move(sprite.wrist),arc*sign*clamp(turn*(1-t)),twist*sign*(1-t));
    }
    return layers;
  }};
}

export function cheek(time: number): Gesture {
  const lift = sample([[0,0],[.28,0],[1.28,1],[3.25,1],[4.3,0]], time);
  return { lift, solve(space, t) {
    const layers: ArmLayers = {};
    // The palm follows the live jaw. The elbow stays with the torso.
    const { jaw, elbow, wristOffset, arc, twist } = rig.cheek;
    const [x,y] = space.head(jaw[0],jaw[1]);
    bend(layers,space,'L','cheek',t,sprites.cheek.L,space.body(elbow[0],elbow[1]),
      [x+wristOffset[0],y+wristOffset[1]],arc,twist);
    return layers;
  }};
}
