import { Clapperboard, Repeat, Square } from 'lucide-react';
import type { MotionClip, MotionStatus } from '../engine/motion';
import { useI18n } from '../i18n/translations';

interface MotionPanelProps {
  clips: readonly MotionClip[];
  status: MotionStatus;
  onPlay: (index: number, cycle: boolean) => void;
  onStop: () => void;
}

export function MotionPanel({ clips, status, onPlay, onStop }: MotionPanelProps) {
  const { locale } = useI18n();
  const zh = locale.startsWith('zh');
  const loop = zh ? '轮播' : 'Cycle';
  const stop = zh ? '停止' : 'Stop';
  return (
    <section className="pointer-events-auto flex flex-col gap-2" data-motion-panel="">
      <div className="flex items-center gap-1.5">
        <Clapperboard className="w-3.5 h-3.5 text-[var(--md-sys-color-primary)]" />
        <h2 className="flex-1 text-[12.5px] font-semibold">{zh ? '动作' : 'Motions'}</h2>
        <button
          type="button"
          aria-pressed={status.cycling}
          onClick={() => status.cycling ? onStop() : onPlay(0, true)}
          className="md3-interactive rounded-full py-1 px-2 text-[11px] flex items-center gap-1 cursor-pointer"
          style={{
            color: 'var(--md-sys-color-primary)',
            background: status.cycling ? 'var(--md-sys-color-primary-container)' : 'transparent',
          }}
        >
          <Repeat className="w-3 h-3" />{loop}
        </button>
        <button
          type="button"
          disabled={!status.active}
          onClick={onStop}
          className="md3-interactive flex items-center gap-1 text-[11px] py-1 px-1 disabled:opacity-40 enabled:cursor-pointer"
        >
          <Square className="w-2.5 h-2.5" />{stop}
        </button>
      </div>
      <div className={`grid grid-cols-3 gap-1.5 ${clips.length > 6 && zh ? '' : 'lg:grid-cols-2'}`}>
        {clips.map((clip, index) => {
          const selected = status.active === clip.id;
          return (
            <button
              key={clip.id}
              type="button"
              data-motion={clip.id}
              aria-pressed={selected}
              onClick={() => onPlay(index, false)}
              className="md3-interactive h-9 lg:h-8 rounded-[10px] text-[12px] font-medium cursor-pointer"
              style={{
                background: selected ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-surface-container)',
                color: selected ? 'var(--md-sys-color-on-primary)' : 'var(--md-sys-color-on-surface)',
                border: '1px solid ' + (selected ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-outline-variant)'),
              }}
            >
              {zh ? clip.nameZh : clip.name}
            </button>
          );
        })}
      </div>
    </section>
  );
}
