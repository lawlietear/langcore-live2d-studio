import type { ParamId, ParamValues } from '../types/live2d';

type Key = readonly [seconds: number, value: number];
export type Point = readonly [number, number];
export type ArmTransform = (x: number, y: number, out: Float32Array, offset: number) => void;
export type ArmLayers = Record<string, ArmTransform | null>;
export interface ArmSpace {
  body: (x: number, y: number) => Point;
  head: (x: number, y: number) => Point;
}
export interface Gesture {
  lift: number;
  solve: (space: ArmSpace, lift: number) => ArmLayers;
}
export interface MotionClip {
  id: string;
  name: string;
  nameZh: string;
  duration: number;
  tracks: Partial<Record<ParamId, readonly Key[]>>;
  gesture?: (seconds: number) => Gesture;
}

export interface MotionStatus {
  active: string | null;
  cycling: boolean;
}

const ease = (t: number) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};

export function sample(keys: readonly Key[], time: number): number {
  for (let i = 1; i < keys.length; i++) {
    const [end, value] = keys[i];
    if (time <= end) {
      const [start, from] = keys[i - 1];
      return from + (value - from) * ease((time - start) / (end - start));
    }
  }
  return keys[keys.length - 1][1];
}

// Mix into this frame's pose before physics. Manual settings and tracking keep
// updating underneath, so the return pose can follow a moving cursor.
export class MotionPlayer {
  private clips: readonly MotionClip[] = [];
  private index = 0;
  private time = 0;
  private cycling = false;
  private previous: Partial<ParamValues> | null = null;
  private last: Partial<ParamValues> = {};
  private keys: ParamId[] = [];
  private releasing: Gesture | null = null;
  gesture: Gesture | null = null;

  constructor(private readonly publish: (status: MotionStatus) => void) {}

  play(clips: readonly MotionClip[], index: number, cycling: boolean) {
    this.releasing = this.gesture;
    this.clips = clips;
    this.index = index;
    this.time = 0;
    this.cycling = cycling;
    this.previous = this.last;
    this.last = {};
    this.keys = Object.keys(clips[index].tracks) as ParamId[];
    this.publish({ active: clips[index].id, cycling });
  }

  stop(immediate = false) {
    if (this.clips.length === 0 && !immediate) return;
    this.previous = immediate ? null : this.last;
    this.releasing = immediate ? null : this.gesture;
    if (immediate) this.gesture = null;
    this.last = {};
    this.clips = [];
    this.cycling = false;
    this.time = 0;
    this.publish({ active: null, cycling: false });
  }

  step(dt: number, pose: ParamValues): boolean {
    if (!this.clips.length && !this.previous) return false;
    this.time += dt;
    const fade = ease(this.time / 0.30);
    if (this.previous && fade < 1) {
      for (const key of Object.keys(this.previous) as ParamId[]) {
        pose[key] += (this.previous[key]! - pose[key]) * (1 - fade);
        this.last[key] = pose[key];
      }
    } else if (this.previous) {
      this.previous = null;
      this.last = {};
    }
    const clip = this.clips[this.index];
    // Retract the old arm before another pose uses that shoulder.
    if (this.releasing && fade < 1) {
      this.gesture = { ...this.releasing, lift: this.releasing.lift * (1 - fade) };
    } else {
      this.releasing = null;
      const next = clip?.gesture?.(this.time);
      this.gesture = next && next.lift > 0 ? next : null;
    }
    if (!clip) return false;
    if (this.time >= clip.duration) {
      this.last = {};
      if (!this.cycling) this.stop(true);
      else if (this.time >= clip.duration + 0.75) {
        this.play(this.clips, (this.index + 1) % this.clips.length, true);
      }
      return false;
    }
    const weight = fade * ease((clip.duration - this.time) / 0.44);
    for (const key of this.keys) {
      const value = sample(clip.tracks[key]!, this.time);
      pose[key] += (value - pose[key]) * weight;
      this.last[key] = pose[key];
    }
    return clip.tracks.ParamEyeLOpen !== undefined || clip.tracks.ParamEyeROpen !== undefined;
  }
}
