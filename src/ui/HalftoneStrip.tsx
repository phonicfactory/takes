import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { resample } from "../lib/levels";
import { clock } from "../lib/words";

const PITCH = 5;

interface Props {
  levels: number[];
  /** 0 to 1. Dots past it are drawn lighter. */
  progress?: number;
  /** 0 to 1 positions of marked moments. */
  marks?: number[];
  /** Draw the newest levels at the right edge, moving, instead of the whole take. */
  live?: boolean;
  height?: number;
  className?: string;
  /** Makes it a scrubber. */
  scrub?: { durationMs: number; onSeek: (progress: number) => void };
}

/** A recording as printed dots: louder is taller and heavier. Doubles as the scrubber. */
export function HalftoneStrip({ levels, progress = 1, marks = [], live = false, height = 44, className = "", scrub }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const draw = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = el.clientWidth;
      const ctx = el.getContext("2d");
      if (!ctx || width === 0) return;
      el.width = width * ratio;
      el.height = height * ratio;
      ctx.scale(ratio, ratio);
      const style = getComputedStyle(el);
      const ink = style.getPropertyValue("--voice");
      const columns = Math.floor(width / PITCH);
      const shown = live ? [...Array<number>(Math.max(0, columns - levels.length)).fill(0), ...levels.slice(-columns)] : resample(levels, columns);
      const rows = Math.floor(height / PITCH / 2);
      ctx.fillStyle = ink;
      shown.forEach((level, column) => {
        const loud = level / 100;
        const reach = loud * rows;
        ctx.globalAlpha = (column + 0.5) / columns <= progress ? 1 : 0.35;
        for (let row = 0; row <= Math.max(0, Math.ceil(reach) - 1); row++) {
          const size = row === 0 ? 0.7 + loud * 1.6 : Math.max(0.5, (1 - row / (reach + 1)) * 2.4);
          for (const side of row === 0 ? [0] : [-1, 1]) {
            ctx.beginPath();
            ctx.arc((column + 0.5) * PITCH, height / 2 + side * row * PITCH, size, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      });
      ctx.globalAlpha = 1;
      ctx.fillStyle = style.getPropertyValue("--ink");
      for (const mark of marks) ctx.fillRect(Math.min(width - 2, mark * width), 0, 2, 7);
      if (scrub && progress > 0 && progress < 1) {
        ctx.fillStyle = style.getPropertyValue("--accent-record");
        ctx.fillRect(progress * width - 1, 0, 2, height);
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(el);
    return () => observer.disconnect();
  }, [levels, progress, marks, live, height, scrub]);

  if (!scrub) return <canvas ref={canvas} className={`strip ${className}`} style={{ height }} aria-hidden />;

  const seek = (event: PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    scrub.onSeek(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)));
  };
  const step = (event: KeyboardEvent) => {
    const by = { ArrowRight: 5000, ArrowLeft: -5000, ArrowUp: 5000, ArrowDown: -5000 }[event.key];
    const to = event.key === "Home" ? 0 : event.key === "End" ? 1 : by === undefined ? null : progress + by / (scrub.durationMs || 1);
    if (to === null) return;
    event.preventDefault();
    scrub.onSeek(Math.min(1, Math.max(0, to)));
  };
  return (
    <canvas
      ref={canvas}
      className={`strip strip-scrub ${className}`}
      style={{ height }}
      role="slider"
      tabIndex={0}
      aria-label="Position"
      aria-valuemin={0}
      aria-valuemax={Math.round(scrub.durationMs / 1000)}
      aria-valuenow={Math.round((progress * scrub.durationMs) / 1000)}
      aria-valuetext={clock(progress * scrub.durationMs)}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        seek(event);
      }}
      onPointerMove={(event) => event.buttons > 0 && seek(event)}
      onKeyDown={step}
    />
  );
}
