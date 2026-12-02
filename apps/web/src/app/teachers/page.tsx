'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Calendar, Search, SlidersHorizontal, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useViewerTimeZone } from '@/lib/timezone-context';
import { formatTimeZoneLabel } from '@tutoring/shared';
import {
  M3Alert,
  M3Button,
  M3Card,
  M3EmptyState,
  M3LoadingCards,
} from '@/components/m3/M3Primitives';
import { TeacherProfileCard } from '@/components/m3/DomainCards';

export default function TeachersDirectoryPage() {
  const { viewerTz } = useViewerTimeZone();
  const [teachers, setTeachers] = useState<any[]>([]);
  const [catalog, setCatalog] = useState<Record<string, string[]>>({ SUBJECT: [], GRADE: [], CURRICULUM: [], LANGUAGE: [] });
  const [filters, setFilters] = useState({ subject: '', grade: '', curriculum: '', language: '', search: '' });
  const [selectedTeacher, setSelectedTeacher] = useState<any | null>(null);
  const [slots, setSlots] = useState<any[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch('/api/v1/public/catalog')
      .then((res) => setCatalog(res.catalog))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });
    apiFetch<{ teachers: any[] }>(`/api/v1/public/teachers?${params.toString()}`)
      .then((res) => setTeachers(res.teachers))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [filters]);

  // Re-fetch selected teacher slots whenever header time zone changes
  useEffect(() => {
    if (selectedTeacher) {
      inspectSlots(selectedTeacher, viewerTz);
    }
  }, [viewerTz]);

  async function inspectSlots(teacher: any, zone = viewerTz) {
    setSelectedTeacher(teacher);
    setSlotsLoading(true);
    try {
      const res = await apiFetch<{ slots: any[] }>(
        `/api/v1/public/teachers/${teacher.id}/slots?viewerTimeZone=${encodeURIComponent(zone)}`
      );
      setSlots(res.slots);
    } catch {
      setSlots([]);
    } finally {
      setSlotsLoading(false);
    }
  }

  const hasActiveFilters = Object.values(filters).some(Boolean);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 space-y-6">
      {/* Subject Quick-Filter Chips + Search Surface */}
      <M3Card variant="outlined" className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-m3-on-surface-variant mr-1">
            <SlidersHorizontal className="w-3.5 h-3.5 text-m3-primary" aria-hidden="true" />
            Subjects:
          </span>
          <button
            type="button"
            onClick={() => setFilters({ ...filters, subject: '' })}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
              !filters.subject
                ? 'bg-m3-primary text-white shadow-m3-1'
                : 'bg-m3-surface-container text-m3-on-surface-variant hover:bg-m3-surface-high'
            }`}
          >
            All
          </button>
          {(catalog.SUBJECT ?? []).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setFilters({ ...filters, subject: filters.subject === s ? '' : s })}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                filters.subject === s
                  ? 'bg-m3-primary-container text-m3-on-primary-container border border-m3-primary/40'
                  : 'bg-m3-surface-container text-m3-on-surface-variant hover:bg-m3-surface-high'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-m3-outline absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              placeholder="Search name, topic, approach..."
              value={filters.search}
              onChange={(e) => setFilters({ ...filters, search: e.target.value })}
              className="w-full pl-10 pr-4 py-2.5 rounded-full border border-m3-outline-variant bg-m3-surface-low text-sm focus:bg-white"
              aria-label="Search teachers"
            />
          </div>
          <select
            value={filters.grade}
            onChange={(e) => setFilters({ ...filters, grade: e.target.value })}
            className="rounded-full border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
            aria-label="Filter by grade"
          >
            <option value="">All Grade Levels</option>
            {(catalog.GRADE ?? []).map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>
          <select
            value={filters.curriculum}
            onChange={(e) => setFilters({ ...filters, curriculum: e.target.value })}
            className="rounded-full border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
            aria-label="Filter by curriculum"
          >
            <option value="">All Curricula</option>
            {(catalog.CURRICULUM ?? []).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select
            value={filters.language}
            onChange={(e) => setFilters({ ...filters, language: e.target.value })}
            className="rounded-full border border-m3-outline-variant bg-m3-surface-low px-4 py-2.5 text-sm"
            aria-label="Filter by language"
          >
            <option value="">All Languages</option>
            {(catalog.LANGUAGE ?? []).map((l) => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>
        </div>

        {hasActiveFilters && (
          <div className="flex items-center justify-between pt-1 text-xs">
            <span className="text-m3-on-surface-variant">Showing {teachers.length} matching teacher(s)</span>
            <M3Button
              type="button"
              variant="text"
              tone="blue"
              size="sm"
              onClick={() => setFilters({ subject: '', grade: '', curriculum: '', language: '', search: '' })}
            >
              Clear all filters
            </M3Button>
          </div>
        )}
      </M3Card>

      {error && <M3Alert tone="error">Failed to load teachers: {error}</M3Alert>}

      {loading ? (
        <M3LoadingCards count={3} />
      ) : teachers.length === 0 ? (
        <M3EmptyState
          title="No active teachers match those filters"
          description="Try broadening your subject or curriculum filters, or submit a Course Matching Request for our operations team to curate options."
          action={
            <Link
              href="/student"
              className="inline-flex items-center justify-center rounded-full px-5 py-2.5 text-sm font-semibold bg-m3-primary text-white hover:bg-m3-primary-hover shadow-m3-1"
            >
              Submit a Course Matching Request
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {teachers.map((t, idx) => (
            <TeacherProfileCard
              key={t.id}
              teacher={t}
              index={idx}
              viewerTz={viewerTz}
              onInspectSlots={() => inspectSlots(t)}
              bookHref="/student"
            />
          ))}
        </div>
      )}

      {/* Interactive Bookable Slots Panel */}
      {selectedTeacher && (
        <M3Card variant="elevated" accent="blue" className="p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-m3-on-surface">
                Available Slots — {selectedTeacher.full_name}
              </h2>
              <p className="text-xs text-m3-on-surface-variant mt-1">
                All available slots are shown in your time zone: <strong>{formatTimeZoneLabel(viewerTz)}</strong>.
              </p>
            </div>
            <M3Button type="button" variant="tonal" tone="neutral" size="sm" onClick={() => setSelectedTeacher(null)}>
              <X className="w-4 h-4" aria-hidden="true" /> Close
            </M3Button>
          </div>

          {slotsLoading ? (
            <div className="text-sm text-m3-on-surface-variant py-4">Calculating open slots...</div>
          ) : slots.length === 0 ? (
            <M3Alert tone="warning">No open slots in the next 14 days for this teacher.</M3Alert>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {slots.slice(0, 12).map((s) => (
                <div
                  key={s.startsAtUtc}
                  className="rounded-m3-lg border border-m3-outline-variant/80 bg-m3-surface-low p-4 flex flex-col justify-between gap-3 hover:border-m3-primary/50 transition"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-m3-on-surface">
                    <Calendar className="w-3.5 h-3.5 text-m3-primary shrink-0" aria-hidden="true" />
                    <span>{s.viewerDisplay.fullLabel}</span>
                  </div>
                  <Link
                    href={`/student?teacherId=${selectedTeacher.id}&slot=${encodeURIComponent(s.startsAtUtc)}`}
                    className="inline-flex items-center justify-center rounded-full px-4 py-2 text-xs font-semibold bg-m3-primary text-white hover:bg-m3-primary-hover shadow-m3-1 transition"
                  >
                    Book a Session ({s.durationMinutes} min)
                  </Link>
                </div>
              ))}
            </div>
          )}
        </M3Card>
      )}
    </div>
  );
}
