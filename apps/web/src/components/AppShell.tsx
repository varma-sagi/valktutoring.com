'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BookOpen,
  Compass,
  GraduationCap,
  LayoutDashboard,
  LogIn,
  LogOut,
  Shield,
  UserPlus,
} from 'lucide-react';
import { apiFetch, getStoredToken, setStoredToken } from '@/lib/api';
import { TimeZoneContext } from '@/lib/timezone-context';
import { ValkLogo } from '@/components/ValkLogo';
import type { AuthUser } from '@tutoring/shared';
import { COMMON_TIME_ZONES, formatTimeZoneLabel, isStaffRole } from '@tutoring/shared';

interface NavItem {
  href: string;
  label: string;
  shortLabel: string;
  Icon: React.ComponentType<{ className?: string }>;
}

const COMMON_ZONES = COMMON_TIME_ZONES.map((z) => z.iana);
const TZ_OVERRIDE_KEY = 'valk_viewer_tz_override';

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [viewerTz, setViewerTzState] = useState('America/Toronto');

  function setViewerTz(nextTz: string) {
    setViewerTzState(nextTz);
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(TZ_OVERRIDE_KEY, nextTz);
    }
  }

  useEffect(() => {
    const token = getStoredToken();
    const savedOverride =
      typeof window !== 'undefined' ? window.sessionStorage.getItem(TZ_OVERRIDE_KEY) : null;

    if (!token) {
      setUser(null);
      if (savedOverride) {
        setViewerTzState(savedOverride);
      } else {
        try {
          const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
          if (detected) setViewerTzState(detected);
        } catch {
          // keep default
        }
      }
      setLoaded(true);
      return;
    }

    apiFetch<{ user: AuthUser }>('/api/v1/auth/me')
      .then((res) => {
        setUser(res.user);
        if (savedOverride) {
          setViewerTzState(savedOverride);
        } else if (res.user.ianaTimeZone) {
          setViewerTzState(res.user.ianaTimeZone);
        }
        // Students & guardians landing on "/" go straight to their dashboard with upcoming sessions
        if (pathname === '/' && (res.user.role === 'STUDENT' || res.user.role === 'GUARDIAN')) {
          router.replace('/student');
        }
      })
      .catch(() => {
        setStoredToken(null);
        setUser(null);
      })
      .finally(() => setLoaded(true));
  }, [pathname, router]);

  async function handleLogout() {
    try {
      await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(TZ_OVERRIDE_KEY);
    }
    setStoredToken(null);
    setUser(null);
    router.push('/');
  }

  const isLearnerOrGuardian = Boolean(
    user && (user.role === 'STUDENT' || user.role === 'GUARDIAN')
  );

  // Build role-appropriate navigation items (Students never see "Teach With Us")
  const navItems: NavItem[] = [];
  if (isLearnerOrGuardian) {
    navItems.push(
      {
        href: '/student',
        label: user?.role === 'GUARDIAN' ? 'Guardian Dashboard' : 'Dashboard',
        shortLabel: 'Dashboard',
        Icon: LayoutDashboard,
      },
      { href: '/teachers', label: 'Find Teachers', shortLabel: 'Teachers', Icon: Compass }
    );
  } else if (user && user.role === 'TEACHER') {
    if (user.teacherLifecycleStatus === 'APPLICANT') {
      navItems.push({ href: '/applicant', label: 'Applicant Portal', shortLabel: 'Apply', Icon: GraduationCap });
    } else if (user.teacherLifecycleStatus === 'SELECTED_TRAINING') {
      navItems.push(
        { href: '/teacher/training', label: 'Onboarding & Training', shortLabel: 'Training', Icon: GraduationCap },
        { href: '/teacher/practice', label: 'Practice Classroom', shortLabel: 'Practice', Icon: BookOpen }
      );
    } else {
      navItems.push(
        { href: '/teacher', label: 'Teacher Portal', shortLabel: 'Classes', Icon: BookOpen },
        { href: '/teacher/practice', label: 'Practice Room', shortLabel: 'Practice', Icon: GraduationCap }
      );
    }
  } else if (user && isStaffRole(user.role)) {
    navItems.push({ href: '/staff', label: `Staff (${user.role})`, shortLabel: 'Staff', Icon: Shield });
  } else {
    navItems.push(
      { href: '/teachers', label: 'Find Teachers', shortLabel: 'Teachers', Icon: Compass }
    );
    if (loaded && !user) {
      navItems.push({ href: '/login', label: 'Sign In', shortLabel: 'Sign In', Icon: LogIn });
    }
  }

  const logoHref = isLearnerOrGuardian
    ? '/student'
    : user?.role === 'TEACHER'
      ? user.teacherLifecycleStatus === 'APPLICANT'
        ? '/applicant'
        : user.teacherLifecycleStatus === 'SELECTED_TRAINING'
          ? '/teacher/training'
          : '/teacher'
      : user && isStaffRole(user.role)
        ? '/staff'
        : '/';

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

  const tzOptions = Array.from(new Set([viewerTz, ...COMMON_ZONES]));

  return (
    <TimeZoneContext.Provider value={{ viewerTz, setViewerTz }}>
      <div className="min-h-screen flex flex-col bg-m3-surface text-m3-on-surface">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 rounded-full bg-m3-primary text-white px-5 py-2.5 text-sm font-semibold shadow-m3-2"
        >
          Skip to main content
        </a>

        {/* Google-inspired 4-color top hairline */}
        <div className="h-1 w-full m3-google-bar sticky top-0 z-50" aria-hidden="true" />

        {/* Top App Bar */}
        <header className="sticky top-1 z-40 bg-white/95 backdrop-blur border-b border-m3-outline-variant/80">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-6 min-w-0">
              <Link href={logoHref} className="shrink-0 py-1">
                <ValkLogo />
              </Link>

              {/* Laptop / Desktop Persistent Navigation (>= 1024px) */}
              <nav aria-label="Primary navigation" className="hidden lg:flex items-center gap-1">
                {navItems
                  .filter((item) => item.href !== '/login')
                  .map(({ href, label, Icon }) => {
                    const active = isActive(href);
                    return (
                      <Link
                        key={href}
                        href={href}
                        aria-current={active ? 'page' : undefined}
                        className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold transition duration-150 ease-m3 ${
                          active
                            ? 'bg-m3-primary-container text-m3-on-primary-container'
                            : 'text-m3-on-surface-variant hover:bg-m3-surface-container hover:text-m3-on-surface'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{label}</span>
                      </Link>
                    );
                  })}
              </nav>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {/* Time Zone dropdown directly to the left of user name (no visible label) */}
              <select
                aria-label="Time zone"
                value={viewerTz}
                onChange={(e) => setViewerTz(e.target.value)}
                className="rounded-full border border-m3-outline-variant bg-m3-surface-low hover:bg-white px-3 py-1.5 text-xs font-semibold text-m3-on-surface cursor-pointer max-w-[148px] sm:max-w-none"
              >
                {tzOptions.map((z) => (
                  <option key={z} value={z}>
                    {formatTimeZoneLabel(z)}
                  </option>
                ))}
              </select>

              {loaded && user ? (
                <div className="flex items-center gap-1.5">
                  <div className="hidden sm:flex items-center gap-2 rounded-full bg-m3-surface-container px-3.5 py-1.5 border border-m3-outline-variant/60">
                    <span className="h-6 w-6 rounded-full bg-m3-primary text-white text-xs font-bold flex items-center justify-center">
                      {user.fullName[0]?.toUpperCase()}
                    </span>
                    <span className="text-xs font-semibold text-m3-on-surface">{user.fullName}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    aria-label="Sign out"
                    title="Sign out"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-m3-outline-variant bg-white text-m3-on-surface-variant hover:bg-m3-error-container-soft hover:text-m3-error hover:border-m3-error/30 transition"
                  >
                    <LogOut className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <>
                  <Link
                    href="/login"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-sm font-semibold text-m3-primary hover:bg-m3-primary-container-soft transition"
                  >
                    Sign in
                  </Link>
                  <Link
                    href="/register"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-m3-primary text-white text-sm font-semibold hover:bg-m3-primary-hover shadow-m3-1 transition"
                  >
                    <UserPlus className="w-4 h-4 hidden sm:block" aria-hidden="true" />
                    <span>Get Started</span>
                  </Link>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Body Wrapper with Tablet Navigation Rail (768px - 1023px) */}
        <div className="flex-1 flex min-w-0">
          <aside
            aria-label="Tablet navigation rail"
            className="hidden md:flex lg:hidden flex-col items-center w-20 shrink-0 bg-white border-r border-m3-outline-variant/70 py-4 gap-3 sticky top-[68px] h-[calc(100vh-68px)]"
          >
            {navItems.map(({ href, shortLabel, Icon }) => {
              const active = isActive(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className="flex flex-col items-center gap-1 w-full px-1 group"
                >
                  <span
                    className={`flex items-center justify-center w-14 h-8 rounded-full transition duration-150 ease-m3 ${
                      active
                        ? 'bg-m3-primary-container text-m3-on-primary-container'
                        : 'text-m3-on-surface-variant group-hover:bg-m3-surface-container'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </span>
                  <span
                    className={`text-[11px] font-semibold text-center leading-tight ${
                      active ? 'text-m3-on-surface' : 'text-m3-on-surface-variant'
                    }`}
                  >
                    {shortLabel}
                  </span>
                </Link>
              );
            })}
          </aside>

          <div className="flex-1 flex flex-col min-w-0 pb-20 md:pb-0">
            <main id="main-content" className="flex-1 min-w-0">
              {children}
            </main>

            <footer className="bg-white border-t border-m3-outline-variant/70 py-6 text-xs text-m3-on-surface-variant mt-10">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-wrap items-center justify-between gap-4">
                <ValkLogo />
                <span>© {new Date().getFullYear()} VALK · Value-Added Learning for Kids</span>
              </div>
            </footer>
          </div>
        </div>

        {/* Phone M3 Bottom Navigation Bar (< 768px) */}
        <nav
          aria-label="Mobile bottom navigation"
          className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-m3-outline-variant/80 px-2 pt-2 pb-safe shadow-m3-2"
        >
          <div className="flex items-center justify-around">
            {navItems.slice(0, 5).map(({ href, shortLabel, Icon }) => {
              const active = isActive(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className="flex flex-col items-center gap-1 min-w-[60px]"
                >
                  <span
                    className={`flex items-center justify-center w-14 h-8 rounded-full transition duration-150 ease-m3 ${
                      active
                        ? 'bg-m3-primary-container text-m3-on-primary-container'
                        : 'text-m3-on-surface-variant'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </span>
                  <span
                    className={`text-[11px] font-semibold ${
                      active ? 'text-m3-on-surface' : 'text-m3-on-surface-variant'
                    }`}
                  >
                    {shortLabel}
                  </span>
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
    </TimeZoneContext.Provider>
  );
}
