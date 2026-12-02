'use client';

import React, { useRef, useState } from 'react';

interface ResizableSplitProps {
  left: React.ReactNode;
  right: React.ReactNode;
  initialLeftPct?: number;
}

export function ResizableSplit({ left, right, initialLeftPct = 62 }: ResizableSplitProps) {
  const [leftPct, setLeftPct] = useState(initialLeftPct);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    setLeftPct(Math.min(78, Math.max(25, Math.round(pct))));
  }

  function onPointerUp() {
    draggingRef.current = false;
  }

  return (
    <div ref={containerRef} className="flex flex-col lg:flex-row gap-4 lg:gap-0 w-full">
      <div className="lg:pr-2 min-w-0" style={{ flexBasis: `${leftPct}%`, flexGrow: 0, flexShrink: 0 }}>
        {left}
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize workspace panes"
        aria-valuenow={leftPct}
        aria-valuemin={25}
        aria-valuemax={78}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setLeftPct((p) => Math.max(25, p - 4));
          if (e.key === 'ArrowRight') setLeftPct((p) => Math.min(78, p + 4));
        }}
        className="hidden lg:flex w-3 cursor-col-resize items-center justify-center group"
      >
        <div className="w-1.5 h-16 rounded-full bg-m3-outline-variant group-hover:bg-m3-primary transition" />
      </div>
      <div className="lg:pl-2 flex-1 min-w-0">{right}</div>
    </div>
  );
}
