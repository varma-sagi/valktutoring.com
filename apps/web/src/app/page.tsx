import Link from 'next/link';
import {
  ArrowRight,
  Award,
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Compass,
  FileCheck2,
  Globe2,
  Laptop,
  PlayCircle,
  ShieldCheck,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import { M3Card, M3Chip } from '@/components/m3/M3Primitives';

export default function HomePage() {
  const familyPillars = [
    {
      title: 'Hand-Selected Subject Specialists',
      desc: 'Every VALK educator is individually selected, trained on our digital teaching studio, and certified for your child’s curriculum before ever meeting a student.',
      accent: 'blue' as const,
      iconBg: 'bg-m3-primary-container-soft text-m3-primary',
      Icon: Award,
    },
    {
      title: 'Full-Class Replays & Searchable Recaps',
      desc: 'Never lose an explanation before an exam. With consent, lessons capture screen shares, whiteboards, voice-to-text transcripts, and class chat for effortless homework revision.',
      accent: 'green' as const,
      iconBg: 'bg-m3-secondary-container-soft text-m3-secondary',
      Icon: PlayCircle,
    },
    {
      title: 'Built-In Parent & Guardian Peace of Mind',
      desc: 'Parents get their own dedicated login to track schedules, attendance, homework progress, teacher feedback, and billing — while live classrooms stay strictly private for students.',
      accent: 'yellow' as const,
      iconBg: 'bg-m3-tertiary-container-soft text-m3-tertiary',
      Icon: ShieldCheck,
    },
    {
      title: 'Flexible Prepaid Hours — Zero Subscriptions',
      desc: 'Purchase tutoring hour packs tracked to the exact minute. Schedule across any local time zone with transparent cancellation protection and instant receipts.',
      accent: 'red' as const,
      iconBg: 'bg-m3-error-container-soft text-m3-error',
      Icon: Clock,
    },
  ];

  const steps = [
    {
      num: '01',
      title: 'Create Your Student or Parent Account',
      desc: 'Share your child’s grade, curriculum, subjects, learning goals, and preferred local time zone in under two minutes.',
      accent: 'blue' as const,
      iconBg: 'bg-m3-primary-container-soft text-m3-primary',
      Icon: Users,
    },
    {
      num: '02',
      title: 'Choose a Specialist Teacher',
      desc: 'Browse our curated faculty by subject, curriculum, and language — or let our academic team recommend the ideal match.',
      accent: 'green' as const,
      iconBg: 'bg-m3-secondary-container-soft text-m3-secondary',
      Icon: Compass,
    },
    {
      num: '03',
      title: 'Book Locally & Join 1-on-1',
      desc: 'Every slot displays in your exact time zone with automatic reminders. Join from laptop, tablet, Android, or iPhone/iPad.',
      accent: 'yellow' as const,
      iconBg: 'bg-m3-tertiary-container-soft text-m3-tertiary',
      Icon: CalendarCheck,
    },
    {
      num: '04',
      title: 'Revise, Practice & Grow',
      desc: 'Revisit saved whiteboards, lesson recordings, transcripts, and teacher-reviewed homework so concepts truly stick.',
      accent: 'red' as const,
      iconBg: 'bg-m3-error-container-soft text-m3-error',
      Icon: FileCheck2,
    },
  ];

  const curricula = [
    'IB Diploma (HL / SL)',
    'AP Courses & Exams',
    'IGCSE & A-Level',
    'CBSE & ICSE',
    'US Common Core',
    'Ontario OSSD',
    'SAT / ACT Prep',
    'Olympiad Foundations',
  ];

  const subjects = [
    'Mathematics & Calculus',
    'Physics',
    'Chemistry',
    'Biology',
    'Computer Science & Coding',
    'English & Academic Writing',
    'Economics',
    'Middle School STEM',
  ];

  return (
    <div className="space-y-16 pb-12">
      {/* 1. Student & Family Focused Hero */}
      <section className="relative overflow-hidden bg-white border-b border-m3-outline-variant/70">
        {/* Centered VALK Emblem Watermark across the Hero Section */}
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute inset-0 flex items-center justify-center z-0"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/valk-logo.png?v=10"
            alt=""
            className="w-[380px] sm:w-[480px] lg:w-[540px] max-w-none h-auto opacity-[0.14] object-contain"
          />
        </div>

        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-6">
              <div className="flex flex-wrap items-center gap-2">
                <M3Chip tone="blue" className="px-3.5 py-1 text-xs">
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  Value-Added Learning for Kids (VALK)
                </M3Chip>
                <M3Chip tone="green" className="px-3 py-1 text-xs">
                  1-on-1 Live Personalized Tutoring
                </M3Chip>
              </div>

              <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-m3-on-surface leading-[1.12]">
                Focused 1-on-1 tutoring built around{' '}
                <span className="text-m3-primary">your child&apos;s pace, curriculum &amp; goals.</span>
              </h1>

              <div className="space-y-2 max-w-2xl">
                <p className="text-base sm:text-lg font-bold text-m3-on-surface leading-relaxed">
                  Learn live. Revisit key concepts. Prepare with confidence.
                </p>
                <p className="text-base sm:text-lg text-m3-on-surface-variant leading-relaxed">
                  Work through ideas in real time with carefully selected subject specialists. After each lesson, revisit worked examples, use detailed feedback to improve your homework, and replay classes recorded with consent. Focus your revision on what matters most before your next quiz or exam.
                </p>
              </div>

              <div className="flex flex-wrap gap-3 pt-1">
                <Link
                  href="/register"
                  className="inline-flex items-center gap-2 px-6 py-3.5 rounded-full bg-m3-primary text-white text-sm font-semibold hover:bg-m3-primary-hover shadow-m3-2 transition duration-150 ease-m3"
                >
                  Start Learning — Free Account
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/teachers"
                  className="inline-flex items-center gap-2 px-6 py-3.5 rounded-full bg-m3-secondary-container-soft text-m3-on-secondary-container text-sm font-semibold hover:bg-m3-secondary-container transition duration-150 ease-m3"
                >
                  <Compass className="w-4 h-4" aria-hidden="true" />
                  Explore Our Teachers
                </Link>
                <Link
                  href="/login"
                  className="inline-flex items-center gap-2 px-5 py-3.5 rounded-full border border-m3-outline-variant bg-white text-m3-on-surface text-sm font-semibold hover:bg-m3-surface-container transition duration-150 ease-m3"
                >
                  Student &amp; Parent Sign In
                </Link>
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs font-semibold text-m3-on-surface-variant">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-m3-secondary" aria-hidden="true" />
                  100% Live 1-on-1 Classes
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-m3-secondary" aria-hidden="true" />
                  Parent Progress Dashboard
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-m3-secondary" aria-hidden="true" />
                  Laptop, Tab &amp; Mobile Ready
                </span>
              </div>
          </div>

          {/* Interactive Classroom & Recap Highlights */}
          <div className="lg:col-span-5 grid grid-cols-2 gap-3.5">
            <M3Card variant="elevated" accent="blue" className="flex flex-col hover:shadow-m3-2">
              <div className="p-5 space-y-2.5">
                <div className="h-10 w-10 rounded-2xl bg-m3-primary-container-soft text-m3-primary flex items-center justify-center">
                  <Video className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="font-bold text-sm text-m3-on-surface">Interactive Live Studio</div>
                <p className="text-xs text-m3-on-surface-variant leading-relaxed">
                  Shared whiteboards, live presentations, screen sharing, and step-by-step problem solving.
                </p>
              </div>
            </M3Card>

            <M3Card variant="elevated" accent="green" className="flex flex-col hover:shadow-m3-2">
              <div className="p-5 space-y-2.5">
                <div className="h-10 w-10 rounded-2xl bg-m3-secondary-container-soft text-m3-secondary flex items-center justify-center">
                  <PlayCircle className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="font-bold text-sm text-m3-on-surface">Exam-Ready Replays</div>
                <p className="text-xs text-m3-on-surface-variant leading-relaxed">
                  Rewatch full class recordings and click any transcript line to jump directly to that concept.
                </p>
              </div>
            </M3Card>

            <M3Card variant="elevated" accent="yellow" className="flex flex-col hover:shadow-m3-2">
              <div className="p-5 space-y-2.5">
                <div className="h-10 w-10 rounded-2xl bg-m3-tertiary-container-soft text-m3-tertiary flex items-center justify-center">
                  <BookOpen className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="font-bold text-sm text-m3-on-surface">Private Study Notebook</div>
                <p className="text-xs text-m3-on-surface-variant leading-relaxed">
                  Keep personal typed, stylus, and homework drafts organized across web and tablet.
                </p>
              </div>
            </M3Card>

            <M3Card variant="elevated" accent="red" className="flex flex-col hover:shadow-m3-2">
              <div className="p-5 space-y-2.5">
                <div className="h-10 w-10 rounded-2xl bg-m3-error-container-soft text-m3-error flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="font-bold text-sm text-m3-on-surface">Safe &amp; Parent-Approved</div>
                <p className="text-xs text-m3-on-surface-variant leading-relaxed">
                  Private rooms with parent visibility into attendance, homework, feedback, and protected offline review.
                </p>
              </div>
            </M3Card>
          </div>
        </div>
      </section>

      {/* 2. Why Families Choose VALK */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-7">
        <div className="max-w-2xl">
          <M3Chip tone="green">Why Students &amp; Parents Trust VALK</M3Chip>
          <h2 className="mt-2.5 text-2xl sm:text-3xl font-bold text-m3-on-surface">
            More than a video call — a complete learning system for real academic confidence
          </h2>
          <p className="mt-2 text-sm sm:text-base text-m3-on-surface-variant">
            Every feature is crafted to help students master difficult topics faster while keeping parents effortlessly informed.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {familyPillars.map(({ title, desc, accent, iconBg, Icon }) => (
            <M3Card key={title} variant="elevated" accent={accent} className="hover:shadow-m3-2">
              <div className="p-6 flex items-start gap-4">
                <span className={`h-11 w-11 rounded-2xl shrink-0 flex items-center justify-center ${iconBg}`}>
                  <Icon className="w-5 h-5" aria-hidden="true" />
                </span>
                <div className="space-y-1.5">
                  <h3 className="font-bold text-base text-m3-on-surface">{title}</h3>
                  <p className="text-sm text-m3-on-surface-variant leading-relaxed">{desc}</p>
                </div>
              </div>
            </M3Card>
          ))}
        </div>
      </section>

      {/* 3. Global Curricula & Subjects Covered */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <M3Card variant="elevated" accent="google" className="p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-m3-primary">
                <Globe2 className="w-4 h-4" aria-hidden="true" />
                Global Curricula &amp; Time Zones
              </div>
              <h2 className="text-2xl font-bold text-m3-on-surface">
                Aligned with what your child is learning in school this week
              </h2>
              <p className="text-sm text-m3-on-surface-variant">
                Whether preparing for IB exams in Toronto, CBSE boards in India, GCSEs in London, or AP Calculus in the US, VALK schedules seamlessly in your exact local time zone.
              </p>
            </div>
            <Link
              href="/teachers"
              className="inline-flex items-center gap-1.5 rounded-full bg-m3-primary text-white px-5 py-2.5 text-xs sm:text-sm font-semibold hover:bg-m3-primary-hover shadow-m3-1 transition"
            >
              Browse Teachers by Curriculum <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-m3-outline-variant/60">
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-m3-on-surface-variant">
                Supported Curricula
              </h3>
              <div className="flex flex-wrap gap-2">
                {curricula.map((c) => (
                  <M3Chip key={c} tone="blue">{c}</M3Chip>
                ))}
              </div>
            </div>
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-m3-on-surface-variant">
                Popular Subjects
              </h3>
              <div className="flex flex-wrap gap-2">
                {subjects.map((s) => (
                  <M3Chip key={s} tone="green">{s}</M3Chip>
                ))}
              </div>
            </div>
          </div>
        </M3Card>
      </section>

      {/* 4. 4-Step Student & Parent Journey */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="max-w-2xl">
          <h2 className="text-2xl sm:text-3xl font-bold text-m3-on-surface">How Learning Works on VALK</h2>
          <p className="mt-2 text-sm sm:text-base text-m3-on-surface-variant">
            Simple for parents to set up, engaging for students every week, and synced across laptop web, Android, and iPhone/iPad.
          </p>
        </div>
        <div className="mt-7 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {steps.map(({ num, title, desc, accent, iconBg, Icon }) => (
            <M3Card key={num} variant="elevated" accent={accent} className="hover:shadow-m3-2">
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

      {/* 5. Dedicated Student & Parent Experience Split */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <M3Card variant="elevated" accent="blue" className="flex flex-col">
            <div className="p-6 sm:p-7 flex flex-col flex-1 gap-4">
              <M3Chip tone="blue" className="w-fit">For Students</M3Chip>
              <h3 className="text-xl font-bold text-m3-on-surface">
                Your Personal Study Hub — Live &amp; On-Demand
              </h3>
              <ul className="space-y-2.5 text-sm text-m3-on-surface-variant flex-1">
                <li className="flex items-start gap-2">
                  <Laptop className="w-4 h-4 text-m3-primary shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Draw side-by-side with your teacher on named whiteboards and save every board automatically.</span>
                </li>
                <li className="flex items-start gap-2">
                  <PlayCircle className="w-4 h-4 text-m3-primary shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Rewatch past classes with synchronized transcripts &amp; chat whenever homework gets tricky.</span>
                </li>
                <li className="flex items-start gap-2">
                  <FileCheck2 className="w-4 h-4 text-m3-primary shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Save private homework drafts, upload solutions, and get clear teacher feedback.</span>
                </li>
              </ul>
              <Link
                href="/register"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-m3-primary hover:underline pt-1"
              >
                Create a Student Account <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </M3Card>

          <M3Card variant="elevated" accent="green" className="flex flex-col">
            <div className="p-6 sm:p-7 flex flex-col flex-1 gap-4">
              <M3Chip tone="green" className="w-fit">For Parents &amp; Guardians</M3Chip>
              <h3 className="text-xl font-bold text-m3-on-surface">
                Complete Visibility Without Disrupting Class
              </h3>
              <ul className="space-y-2.5 text-sm text-m3-on-surface-variant flex-1">
                <li className="flex items-start gap-2">
                  <Users className="w-4 h-4 text-m3-secondary shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Monitor one or multiple children from a single parent dashboard with instant learner switching.</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-m3-secondary shrink-0 mt-0.5" aria-hidden="true" />
                  <span>See upcoming schedules, attendance, homework status, teacher comments, and exact credit balances.</span>
                </li>
                <li className="flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-m3-secondary shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Granular permissions for recordings, shared materials, reminders, and billing receipts.</span>
                </li>
              </ul>
              <Link
                href="/register"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-m3-secondary hover:underline pt-1"
              >
                Create a Parent / Guardian Account <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </M3Card>
        </div>
      </section>

      {/* 6. Promotional Bottom CTA */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <M3Card variant="elevated" accent="blue" className="p-8 sm:p-10 text-center space-y-5 bg-m3-primary-container-soft/40">
          <h2 className="text-2xl sm:text-3xl font-bold text-m3-on-surface">
            Ready to experience truly personalized 1-on-1 learning?
          </h2>
          <p className="text-sm sm:text-base text-m3-on-surface-variant max-w-2xl mx-auto">
            Create your free VALK student or parent account today, explore our curated subject specialists, and book your first session in your local time zone.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <Link
              href="/register"
              className="inline-flex items-center gap-2 px-7 py-3.5 rounded-full bg-m3-primary text-white text-sm font-semibold hover:bg-m3-primary-hover shadow-m3-2 transition"
            >
              Get Started Free
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
            <Link
              href="/teachers"
              className="inline-flex items-center gap-2 px-6 py-3.5 rounded-full border border-m3-outline-variant bg-white text-m3-on-surface text-sm font-semibold hover:bg-m3-surface-container transition"
            >
              Browse Vetted Teachers
            </Link>
          </div>
        </M3Card>
      </section>
    </div>
  );
}
