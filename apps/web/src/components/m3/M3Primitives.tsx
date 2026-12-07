'use client';

import React from 'react';
import { AlertCircle, CheckCircle2, Info, Sparkles, TriangleAlert } from 'lucide-react';

export type M3Tone = 'blue' | 'green' | 'yellow' | 'red' | 'neutral';

export interface M3ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'filled' | 'tonal' | 'outlined' | 'text';
  tone?: 'blue' | 'green' | 'red' | 'yellow' | 'neutral';
  size?: 'sm' | 'md' | 'lg';
  fullWidth?: boolean;
}

export function M3Button({
  variant = 'filled',
  tone = 'blue',
  size = 'md',
  fullWidth = false,
  className = '',
  children,
  ...rest
}: M3ButtonProps) {
  const sizeClass =
    size === 'sm'
      ? 'px-3.5 py-1.5 text-xs gap-1.5 min-h-[34px]'
      : size === 'lg'
        ? 'px-6 py-3 text-sm gap-2 min-h-[46px]'
        : 'px-5 py-2.5 text-sm gap-2 min-h-[40px]';

  const variantTone: Record<string, string> = {
    'filled:blue': 'bg-m3-primary text-m3-on-primary hover:bg-m3-primary-hover shadow-m3-1 hover:shadow-m3-2',
    'filled:green': 'bg-m3-secondary text-m3-on-secondary hover:bg-m3-secondary-hover shadow-m3-1 hover:shadow-m3-2',
    'filled:red': 'bg-m3-error text-m3-on-error hover:bg-m3-error-hover shadow-m3-1',
    'filled:yellow': 'bg-m3-tertiary-container text-m3-on-tertiary-container hover:bg-[#FDE293] shadow-m3-1',
    'filled:neutral': 'bg-m3-on-surface text-white hover:bg-neutral-800 shadow-m3-1',

    'tonal:blue': 'bg-m3-primary-container-soft text-m3-on-primary-container hover:bg-m3-primary-container',
    'tonal:green': 'bg-m3-secondary-container-soft text-m3-on-secondary-container hover:bg-m3-secondary-container',
    'tonal:red': 'bg-m3-error-container-soft text-m3-on-error-container hover:bg-m3-error-container',
    'tonal:yellow': 'bg-m3-tertiary-container-soft text-m3-on-tertiary-container hover:bg-m3-tertiary-container',
    'tonal:neutral': 'bg-m3-surface-container text-m3-on-surface hover:bg-m3-surface-high',

    'outlined:blue': 'bg-white border border-m3-primary/40 text-m3-primary hover:bg-m3-primary-container-soft',
    'outlined:green': 'bg-white border border-m3-secondary/40 text-m3-secondary hover:bg-m3-secondary-container-soft',
    'outlined:red': 'bg-white border border-m3-error/40 text-m3-error hover:bg-m3-error-container-soft',
    'outlined:yellow': 'bg-white border border-m3-tertiary/40 text-m3-tertiary hover:bg-m3-tertiary-container-soft',
    'outlined:neutral': 'bg-white border border-m3-outline-variant text-m3-on-surface hover:bg-m3-surface-container',

    'text:blue': 'text-m3-primary hover:bg-m3-primary-container-soft',
    'text:green': 'text-m3-secondary hover:bg-m3-secondary-container-soft',
    'text:red': 'text-m3-error hover:bg-m3-error-container-soft',
    'text:yellow': 'text-m3-tertiary hover:bg-m3-tertiary-container-soft',
    'text:neutral': 'text-m3-on-surface-variant hover:bg-m3-surface-container',
  };

  return (
    <button
      className={`inline-flex items-center justify-center rounded-full font-semibold transition duration-150 ease-m3 disabled:opacity-45 disabled:pointer-events-none select-none ${sizeClass} ${variantTone[`${variant}:${tone}`]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function M3Card({
  variant = 'elevated',
  accent,
  className = '',
  children,
}: {
  variant?: 'elevated' | 'filled' | 'outlined';
  accent?: 'blue' | 'green' | 'yellow' | 'red' | 'google';
  className?: string;
  children: React.ReactNode;
}) {
  const base =
    variant === 'elevated'
      ? 'bg-white shadow-m3-1 border border-m3-outline-variant/60'
      : variant === 'filled'
        ? 'bg-m3-surface-container border border-transparent'
        : 'bg-white border border-m3-outline-variant';

  const accentBar =
    accent === 'google'
      ? 'm3-google-bar'
      : accent === 'blue'
        ? 'bg-m3-primary'
        : accent === 'green' || accent === 'yellow'
          ? 'bg-m3-primary/45'
          : accent === 'red'
            ? 'bg-m3-primary/30'
            : null;

  return (
    <div className={`relative rounded-m3-xl overflow-hidden transition duration-200 ease-m3 ${base} ${className}`}>
      {accentBar && (
        <div className={`pointer-events-none absolute top-0 inset-x-0 h-1 ${accentBar}`} aria-hidden="true" />
      )}
      {children}
    </div>
  );
}

export function M3Chip({
  tone = 'neutral',
  className = '',
  children,
}: {
  tone?: M3Tone;
  className?: string;
  children: React.ReactNode;
}) {
  const map: Record<M3Tone, string> = {
    blue: 'bg-m3-primary-container-soft text-m3-on-primary-container border-m3-primary-container',
    green: 'bg-m3-secondary-container-soft text-m3-on-secondary-container border-m3-secondary-container',
    yellow: 'bg-m3-tertiary-container-soft text-m3-on-tertiary-container border-m3-tertiary-container',
    red: 'bg-m3-error-container-soft text-m3-on-error-container border-m3-error-container',
    neutral: 'bg-m3-surface-container text-m3-on-surface-variant border-m3-outline-variant/70',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-xs font-semibold leading-5 ${map[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function M3Alert({
  tone = 'info',
  children,
  className = '',
}: {
  tone?: 'info' | 'success' | 'warning' | 'error';
  children: React.ReactNode;
  className?: string;
}) {
  const styles = {
    info: {
      box: 'bg-m3-primary-container-soft border-m3-primary-container text-m3-on-primary-container',
      Icon: Info,
      role: 'status',
    },
    success: {
      box: 'bg-m3-secondary-container-soft border-m3-secondary-container text-m3-on-secondary-container',
      Icon: CheckCircle2,
      role: 'status',
    },
    warning: {
      box: 'bg-m3-tertiary-container-soft border-m3-tertiary-container text-m3-on-tertiary-container',
      Icon: TriangleAlert,
      role: 'status',
    },
    error: {
      box: 'bg-m3-error-container-soft border-m3-error-container text-m3-on-error-container',
      Icon: AlertCircle,
      role: 'alert',
    },
  }[tone];

  const Icon = styles.Icon;
  return (
    <div
      role={styles.role}
      className={`flex items-start gap-2.5 rounded-m3-lg border px-4 py-3 text-sm ${styles.box} ${className}`}
    >
      <Icon className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function M3LoadingCards({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5" aria-busy="true" aria-label="Loading content">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-m3-xl bg-white border border-m3-outline-variant/60 p-6 shadow-m3-1 animate-pulse space-y-3"
        >
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-full bg-m3-surface-high" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-2/3 rounded bg-m3-surface-high" />
              <div className="h-3 w-1/2 rounded bg-m3-surface-container" />
            </div>
          </div>
          <div className="h-3 w-full rounded bg-m3-surface-container" />
          <div className="h-3 w-4/5 rounded bg-m3-surface-container" />
          <div className="pt-2 flex gap-2">
            <div className="h-9 w-32 rounded-full bg-m3-primary-container-soft" />
            <div className="h-9 w-24 rounded-full bg-m3-surface-container" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function M3EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-m3-xl bg-white border border-m3-outline-variant/70 p-10 text-center shadow-m3-1 max-w-xl mx-auto">
      <div className="mx-auto h-12 w-12 rounded-2xl bg-m3-primary-container-soft text-m3-primary flex items-center justify-center">
        <Sparkles className="w-6 h-6" aria-hidden="true" />
      </div>
      <h3 className="mt-4 text-lg font-semibold text-m3-on-surface">{title}</h3>
      <p className="mt-1.5 text-sm text-m3-on-surface-variant">{description}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}
