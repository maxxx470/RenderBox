'use client';

import { type ReactNode, useEffect, useRef } from 'react';

// Auto-advancing carousel for the landing (owner, 2026-12-07): swipe with a
// finger on a phone, previous / next buttons for a mouse (shown only with a
// fine pointer). It moves one slide every 2.6 s once nobody has touched it for
// 2 s, loops back to the start, and never moves with reduced motion.
const GAP = 16;

export function LandingCarousel({
  children,
  label,
  prevLabel,
  nextLabel,
}: {
  children: ReactNode;
  label: string;
  prevLabel: string;
  nextLabel: string;
}) {
  const ref = useRef<HTMLUListElement>(null);
  const lastGesture = useRef(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const touched = () => {
      lastGesture.current = Date.now();
    };
    const events = ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const;
    events.forEach((e) => el.addEventListener(e, touched, { passive: true }));
    const id = window.setInterval(() => {
      if (Date.now() - lastGesture.current < 2000) return;
      step(el, 1);
    }, 2600);
    return () => {
      window.clearInterval(id);
      events.forEach((e) => el.removeEventListener(e, touched));
    };
  }, []);

  const go = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    lastGesture.current = Date.now();
    step(el, dir);
  };

  const button =
    'absolute top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-xl bg-white text-[#17161F] shadow-[0_8px_24px_rgba(23,22,31,0.18)] transition hover:bg-[#EEF1FF] hover:text-[#2948FC] pointer-fine:flex';

  return (
    <div className="relative">
      <ul
        ref={ref}
        aria-label={label}
        className="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </ul>
      <button
        type="button"
        aria-label={prevLabel}
        onClick={() => go(-1)}
        className={`${button} left-2`}
      >
        <Chevron d="M15 18l-6-6 6-6" />
      </button>
      <button
        type="button"
        aria-label={nextLabel}
        onClick={() => go(1)}
        className={`${button} right-2`}
      >
        <Chevron d="M9 18l6-6-6-6" />
      </button>
    </div>
  );
}

/** One slide forward or back; past either end it wraps round. */
function step(el: HTMLUListElement, dir: 1 | -1) {
  const first = el.firstElementChild as HTMLElement | null;
  if (!first) return;
  const width = first.offsetWidth + GAP;
  const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
  const atStart = el.scrollLeft <= 4;
  let left = el.scrollLeft + dir * width;
  if (dir === 1 && atEnd) left = 0;
  if (dir === -1 && atStart) left = el.scrollWidth;
  el.scrollTo({ left, behavior: 'smooth' });
}

function Chevron({ d }: { d: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

/** Slide widths: most of a phone, two on a tablet, about four on a desktop. */
export const LANDING_SLIDE = 'w-[72%] shrink-0 snap-start min-[640px]:w-[40%] min-[1024px]:w-[23%]';
