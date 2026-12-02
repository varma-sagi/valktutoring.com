import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  CalendarCheck,
  Compass,
  GraduationCap,
  PlayCircle,
  ShieldCheck,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import { M3Card, M3Chip } from '@/components/m3/M3Primitives';

export default function PortalsOverviewPage() {
  const steps = [
    {
      num: '01',
      title: 'Register & Set Goals',
      desc: 'Create a student or linked guardian profile with subjects, curriculum, time zone, and learning preferences.',
      accent: 'blue' as const,
      iconBg: 'bg-m3-primary-container-soft text-m3-primary',
      Icon: Users,
    },
    {
      num: '02',
      title: 'Discover Vetted Teachers',
      desc: 'Browse educators cleared through sequential interviews and legal onboarding, or request a guided match.',
      accent: 'red' as const,
      iconBg: 'bg-m3-error-container-soft text-m3-error',
      Icon: Compass,
    },
    {
      num: '03',
      title: 'Buy Hours & Book Locally',
      desc: 'Purchase prepaid packages tracked in exact integer minutes. Book across Toronto, India, and global IANA zones.',
      accent: 'yellow' as const,
      iconBg: 'bg-m3-tertiary-container-soft text-m3-tertiary',
      Icon: CalendarCheck,
    },
    {
      num: '04',
      title: 'Join Live & Watch Replay',
      desc: 'Learn with synchronized whiteboards and Q&A, then review recordings, searchable transcripts, and private notes.',
      accent: 'green' as const,
      iconBg: 'bg-m3-secondary-container-soft text-m3-secondary',
      Icon: PlayCircle,
    },
  ];

  return (
    <div className="space-y-14 pb-8">
      <section className="bg-white border-b border-m3-outline-variant/70">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-5">
            <M3Chip tone="blue" className="px-3.5 py-1 text-xs">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              VALK Platform Portals &amp; Internal Access
            </M3Chip>

            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-m3-on-surface leading-[1.15]">
              All VALK Workspaces: <span className="text-m3-primary">Students, Educators &amp; Operations</span>
            </h1>

            <p className="text-base text-m3-on-surface-variant leading-relaxed max-w-2xl">
              Direct entry points for educator applications, selected teacher training, active teaching, student/guardian learning, and MFA-protected staff operations.
            </p>

            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                href="/login"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-m3-primary text-white text-sm font-semibold hover:bg-m3-primary-hover shadow-m3-1 transition"
              >
                Unified Sign-In
              </Link>
              <Link
                href="/register?role=teacher"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-m3-secondary text-white text-sm font-semibold hover:bg-m3-secondary-hover shadow-m3-1 transition"
              >
                <GraduationCap className="w-4 h-4" aria-hidden="true" />
                Teacher Applicant Registration
              </Link>
              <Link
                href="/apply"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full border border-m3-outline-variant bg-white text-m3-on-surface text-sm font-semibold hover:bg-m3-surface-container transition"
              >
                Quick Teacher EOI
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5 grid grid-cols-2 gap-3.5">
            <M3Card variant="elevated" accent="blue" className="p-5 space-y-2">
              <div className="h-9 w-9 rounded-2xl bg-m3-primary-container-soft text-m3-primary flex items-center justify-center">
                <Video className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="font-bold text-sm">Live 1-on-1 Studio</div>
              <p className="text-xs text-m3-on-surface-variant">Resizable video, multi-board whiteboard, and live Q&amp;A.</p>
            </M3Card>
            <M3Card variant="elevated" accent="green" className="p-5 space-y-2">
              <div className="h-9 w-9 rounded-2xl bg-m3-secondary-container-soft text-m3-secondary flex items-center justify-center">
                <PlayCircle className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="font-bold text-sm">Searchable Replays</div>
              <p className="text-xs text-m3-on-surface-variant">S3-persisted class recordings and voice-to-text transcripts.</p>
            </M3Card>
            <M3Card variant="elevated" accent="yellow" className="p-5 space-y-2">
              <div className="h-9 w-9 rounded-2xl bg-m3-tertiary-container-soft text-m3-tertiary flex items-center justify-center">
                <BookOpen className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="font-bold text-sm">Training &amp; Practice</div>
              <p className="text-xs text-m3-on-surface-variant">Versioned educator modules and isolated practice classroom.</p>
            </M3Card>
            <M3Card variant="elevated" accent="red" className="p-5 space-y-2">
              <div className="h-9 w-9 rounded-2xl bg-m3-error-container-soft text-m3-error flex items-center justify-center">
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="font-bold text-sm">RBAC &amp; Audit Trail</div>
              <p className="text-xs text-m3-on-surface-variant">MFA-enforced governance for Ops, Recruitment, Finance &amp; Admin.</p>
            </M3Card>
          </div>
        </div>
      </section>

      {/* Dedicated Role Portals */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <M3Card variant="elevated" accent="blue" className="flex flex-col">
            <div className="p-6 flex flex-col flex-1 gap-3">
              <M3Chip tone="blue" className="w-fit">Students &amp; Guardians</M3Chip>
              <h3 className="text-lg font-bold text-m3-on-surface">Unified Learning Dashboard</h3>
              <p className="text-sm text-m3-on-surface-variant flex-1">
                Linked guardian oversight for bookings, materials, recordings, and billing. Book on laptop, join on Android, review on iPad.
              </p>
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-m3-primary hover:underline pt-2"
              >
                Open Student / Guardian Portal <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </M3Card>

          <M3Card variant="elevated" accent="green" className="flex flex-col">
            <div className="p-6 flex flex-col flex-1 gap-3">
              <M3Chip tone="green" className="w-fit">Educators &amp; Applicants</M3Chip>
              <h3 className="text-lg font-bold text-m3-on-surface">Recruitment, Training &amp; Teaching</h3>
              <p className="text-sm text-m3-on-surface-variant flex-1">
                Register an applicant account, verify email, submit EOI, complete assessments &amp; training, test in the Practice Classroom, and teach live.
              </p>
              <div className="flex flex-wrap gap-3 pt-2">
                <Link
                  href="/register?role=teacher"
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-m3-secondary hover:underline"
                >
                  <GraduationCap className="w-4 h-4" aria-hidden="true" />
                  Applicant Account <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/apply"
                  className="inline-flex items-center gap-1 text-sm font-semibold text-m3-on-surface-variant hover:underline"
                >
                  Quick EOI Form
                </Link>
              </div>
            </div>
          </M3Card>

          <M3Card variant="elevated" accent="yellow" className="flex flex-col">
            <div className="p-6 flex flex-col flex-1 gap-3">
              <M3Chip tone="yellow" className="w-fit">Operations, Recruitment, Legal &amp; Finance</M3Chip>
              <h3 className="text-lg font-bold text-m3-on-surface">MFA-Protected Staff Portal</h3>
              <p className="text-sm text-m3-on-surface-variant flex-1">
                Least-privilege queues for screening, assessments, selection approval, training readiness, class operations monitoring, finance, and admin policies.
              </p>
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-m3-tertiary hover:underline pt-2"
              >
                Staff Sign-In (MFA Required) <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </M3Card>
        </div>
      </section>

      {/* 4-Step Overview */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold text-m3-on-surface">Platform Lifecycle Overview</h2>
        </div>
        <div className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {steps.map(({ num, title, desc, accent, iconBg, Icon }) => (
            <M3Card key={num} variant="elevated" accent={accent}>
              <div className="p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <span className={`h-10 w-10 rounded-2xl flex items-center justify-center ${iconBg}`}>
                    <Icon className="w-5 h-5" aria-hidden="true" />
                  </span>
                  <span className="text-xs font-bold text-m3-outline">{num}</span>
                </div>
                <h3 className="font-bold text-base text-m3-on-surface">{title}</h3>
                <p className="text-sm text-m3-on-surface-variant leading-relaxed">{desc}</p>
              </div>
            </M3Card>
          ))}
        </div>
      </section>
    </div>
  );
}
