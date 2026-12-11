'use client';

import { useEffect, useRef } from 'react';

/** Szum gradientowy 2D (Perlin) z losową permutacją; wystarcza do płynnego falowania linii. */
function makeNoise() {
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [p[i], p[j]] = [p[j]!, p[i]!];
  }
  const perm = [...p, ...p];
  const grad = [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const;
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const dot = (h: number, x: number, y: number) => {
    const g = grad[h & 7]!;
    return g[0] * x + g[1] * y;
  };
  return (x: number, y: number) => {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    x -= Math.floor(x);
    y -= Math.floor(y);
    const u = fade(x);
    const v = fade(y);
    const a = perm[X]! + Y;
    const b = perm[X + 1]! + Y;
    return lerp(
      lerp(dot(perm[a]!, x, y), dot(perm[b]!, x - 1, y), u),
      lerp(dot(perm[a + 1]!, x, y - 1), dot(perm[b + 1]!, x - 1, y - 1), u),
      v,
    );
  };
}

/** Punkt linii: spoczynek (x, y), fala z szumu (wx, wy), wychylenie od kursora (cx, cy) i prędkość. */
type Point = { x: number; y: number; wx: number; wy: number; cx: number; cy: number; vx: number; vy: number };

/**
 * Tło ekranów logowania: pionowe linie falujące w polu szumu, odpychane przez kursor (sprężyna z tłumieniem).
 * Kolor z tokenu --waves (jasny i ciemny motyw). Przy prefers-reduced-motion rysuje jedną nieruchomą klatkę.
 */
export function Waves({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const noise = makeNoise();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const X_GAP = 14;
    const Y_GAP = 32;
    let lines: Point[][] = [];
    let w = 0;
    let h = 0;
    let color = '';
    let raf = 0;
    // Kursor: pozycja wygładzona i prędkość, żeby linie „ciągnęły się” za ruchem.
    const mouse = { x: -9999, y: -9999, sx: -9999, sy: -9999, vs: 0, lx: 0, ly: 0, set: false };

    const readColor = () => {
      color = getComputedStyle(canvas).getPropertyValue('--waves').trim() || 'rgba(12,102,228,.18)';
    };
    const build = () => {
      const r = canvas.getBoundingClientRect();
      w = r.width;
      h = r.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cols = Math.ceil((w + 200) / X_GAP);
      const rows = Math.ceil((h + 30) / Y_GAP);
      const x0 = (w - X_GAP * cols) / 2;
      const y0 = (h - Y_GAP * rows) / 2;
      lines = Array.from({ length: cols + 1 }, (_, i) =>
        Array.from({ length: rows + 1 }, (_, j) => ({
          x: x0 + X_GAP * i,
          y: y0 + Y_GAP * j,
          wx: 0,
          wy: 0,
          cx: 0,
          cy: 0,
          vx: 0,
          vy: 0,
        })),
      );
    };

    const step = (t: number) => {
      // Wygładzanie kursora i jego prędkość (siła odpychania rośnie przy szybkim ruchu).
      mouse.sx += (mouse.x - mouse.sx) * 0.1;
      mouse.sy += (mouse.y - mouse.sy) * 0.1;
      const d = Math.hypot(mouse.x - mouse.lx, mouse.y - mouse.ly);
      mouse.vs += (Math.min(d, 100) - mouse.vs) * 0.1;
      mouse.lx = mouse.x;
      mouse.ly = mouse.y;
      for (const line of lines)
        for (const p of line) {
          const n = noise((p.x + t * 0.0125) * 0.002, (p.y + t * 0.005) * 0.0015) * 12;
          const dx = p.x - mouse.sx;
          const dy = p.y - mouse.sy;
          const dist = Math.hypot(dx, dy);
          const l = Math.max(175, mouse.vs);
          if (mouse.set && dist < l) {
            const s = 1 - dist / l;
            const f = Math.cos(dist * 0.001) * s;
            p.vx += Math.cos(Math.atan2(dy, dx)) * f * l * mouse.vs * 0.00065;
            p.vy += Math.sin(Math.atan2(dy, dx)) * f * l * mouse.vs * 0.00065;
          }
          p.vx += (0 - p.cx) * 0.005;
          p.vy += (0 - p.cy) * 0.005;
          p.vx *= 0.925;
          p.vy *= 0.925;
          p.cx = Math.max(-100, Math.min(100, p.cx + p.vx * 2));
          p.cy = Math.max(-100, Math.min(100, p.cy + p.vy * 2));
          p.wx = Math.cos(n) * 32;
          p.wy = Math.sin(n) * 16;
        }
    };

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      for (const line of lines) {
        line.forEach((p, i) => {
          const x = p.x + p.wx + p.cx;
          const y = p.y + p.wy + p.cy;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
      }
      ctx.stroke();
    };

    const frame = (t: number) => {
      step(t);
      draw();
      raf = requestAnimationFrame(frame);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      if (reduce.matches || document.hidden) {
        step(0);
        draw();
      } else raf = requestAnimationFrame(frame);
    };

    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      mouse.x = e.clientX - r.left;
      mouse.y = e.clientY - r.top;
      if (!mouse.set) {
        mouse.sx = mouse.lx = mouse.x;
        mouse.sy = mouse.ly = mouse.y;
        mouse.set = true;
      }
    };
    const onResize = () => {
      build();
      if (reduce.matches) start();
    };
    const theme = new MutationObserver(() => {
      readColor();
      if (reduce.matches) draw();
    });
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => {
      readColor();
      if (reduce.matches) draw();
    };

    readColor();
    build();
    start();
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', start);
    reduce.addEventListener('change', start);
    scheme.addEventListener('change', onScheme);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', start);
      reduce.removeEventListener('change', start);
      scheme.removeEventListener('change', onScheme);
      theme.disconnect();
    };
  }, []);

  return <canvas ref={ref} aria-hidden className={className} />;
}
