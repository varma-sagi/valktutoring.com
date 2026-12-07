'use client';

import React from 'react';

export function ValkLogo({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const iconClass =
    size === 'lg'
      ? 'h-14 w-auto shrink-0 object-contain'
      : 'h-11 w-auto shrink-0 object-contain';

  const lettersClass =
    size === 'lg'
      ? 'text-3xl font-black tracking-tight leading-none'
      : 'text-2xl font-black tracking-tight leading-none';

  const taglineClass =
    size === 'lg'
      ? 'text-xs font-semibold text-m3-on-surface-variant tracking-tight mt-1'
      : 'text-[11px] font-semibold text-m3-on-surface-variant tracking-tight mt-0.5';

  return (
    <div className="inline-flex items-center gap-1 leading-none select-none">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/valk-logo.png?v=12"
        alt=""
        aria-hidden="true"
        className={iconClass}
      />
      <div className="inline-flex flex-col leading-none">
        <span className={`${lettersClass} text-m3-primary`} aria-label="VALK">
          VALK
        </span>
        <span className={taglineClass}>Value-Added Learning for Kids</span>
      </div>
    </div>
  );
}
