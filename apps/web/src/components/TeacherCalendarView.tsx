'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Calendar as CalendarIcon, Clock, Video } from 'lucide-react';
import { formatTimeZoneLabel } from '@tutoring/shared';
import { M3Card, M3Chip } from '@/components/m3/M3Primitives';

type ViewMode = 'DAY' | 'WEEK' | 'MONTH' | 'AGENDA';

const KIND_STYLE: Record<string, { chip: 'blue' | 'green' | 'yellow' | 'red' | 'neutral'; label: string }> = {
  AVAILABLE: { chip: 'green', label: 'Available' },
  BOOKED: { chip: 'blue', label: 'Booked' },
  BLOCKED: { chip: 'yellow', label: 'Blocked / Leave' },
  COMPLETED: { chip: 'neutral', label: 'Completed' },
  CANCELLED: { chip: 'red', label: 'Cancelled' },
};

export function TeacherCalendarView({
  events,
  viewerTimeZone,
}: {
  events: any[];
  viewerTimeZone: string;
}) {
  const [viewMode, setViewMode] = useState<ViewMode>('WEEK');
  const [kindFilter, setKindFilter] = useState<string>('ALL');

  const nowMs = Date.now();
  const filtered = useMemo(() => {
    return events.filter((ev) => {
      if (kindFilter !== 'ALL' && ev.kind !== kindFilter) return false;
      const startMs = Date.parse(ev.startsAtUtc);
      if (viewMode === 'DAY') {
        return Math.abs(startMs - nowMs) <= 24 * 3600_000;
      }
      if (viewMode === 'WEEK') {
        return startMs >= nowMs - 24 * 3600_000 && startMs <= nowMs + 7 * 86400_000;
      }
      if (viewMode === 'MONTH') {
        return startMs >= nowMs - 7 * 86400_000 && startMs <= nowMs + 31 * 86400_000;
      }
      return true;
    });
  }, [events, kindFilter, viewMode, nowMs]);

  const groupedByDate = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const ev of filtered) {
      const dateKey = ev.viewerDisplay?.localDate ?? new Date(ev.startsAtUtc).toDateString();
      const list = map.get(dateKey) ?? [];
      list.push(ev);
      map.set(dateKey, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <div className="space-y-4">
      <M3Card variant="elevated" accent="blue" className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CalendarIcon className="w-5 h-5 text-m3-primary" />
          <div>
            <div className="font-bold text-sm text-m3-on-surface">Interactive Teaching Calendar</div>
            <div className="text-xs text-m3-on-surface-variant">
              Times shown in {formatTimeZoneLabel(viewerTimeZone)}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <div className="flex gap-1 bg-m3-surface-container p-1 rounded-full">
            {(['DAY', 'WEEK', 'MONTH', 'AGENDA'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setViewMode(m)}
                className={`px-3 py-1 rounded-full text-xs font-semibold transition ${
                  viewMode === m ? 'bg-m3-primary text-white shadow-m3-1' : 'text-m3-on-surface-variant'
                }`}
              >
                {m[0] + m.slice(1).toLowerCase()}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter slot status"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
            className="rounded-full border border-m3-outline-variant bg-white px-3 py-1 text-xs font-semibold"
          >
            <option value="ALL">All Slot Types</option>
            <option value="AVAILABLE">Available</option>
            <option value="BOOKED">Booked</option>
            <option value="BLOCKED">Blocked / Leave</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </div>
      </M3Card>

      {groupedByDate.length === 0 ? (
        <M3Card variant="filled" className="p-8 text-center text-sm text-m3-on-surface-variant">
          No calendar slots in this {viewMode.toLowerCase()} window. Add recurring rules or one-off slots in My Availability.
        </M3Card>
      ) : (
        <div className={`grid gap-4 ${viewMode === 'MONTH' ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'}`}>
          {groupedByDate.map(([dateLabel, items]) => (
            <M3Card key={dateLabel} variant="outlined" className="p-4 space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wide text-m3-primary border-b border-m3-outline-variant/60 pb-1.5">
                {dateLabel} ({items.length})
              </div>
              <div className="space-y-2">
                {items.map((ev) => {
                  const st = KIND_STYLE[ev.kind] ?? { chip: 'neutral' as const, label: ev.kind };
                  return (
                    <div
                      key={ev.id}
                      className="p-3 rounded-m3-md bg-m3-surface-low border border-m3-outline-variant/60 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <M3Chip tone={st.chip}>{st.label}</M3Chip>
                          <span className="text-sm font-bold text-m3-on-surface">{ev.title}</span>
                        </div>
                        <div className="text-xs text-m3-on-surface-variant flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {ev.viewerDisplay?.localTimeRange} {ev.viewerDisplay?.zoneAbbr}
                        </div>
                        {ev.sessionExpectationNotes && (
                          <div className="mt-1 rounded-m3-md bg-m3-primary-container-soft/70 border border-m3-primary-container/80 px-2.5 py-1.5 text-xs text-m3-on-surface">
                            <span className="font-semibold text-m3-on-primary-container">Prep notes: </span>
                            <span className="whitespace-pre-wrap">{ev.sessionExpectationNotes}</span>
                          </div>
                        )}
                      </div>
                      {ev.bookingId && ev.canJoinLive && (
                        <Link
                          href={`/classroom/${ev.bookingId}`}
                          className="inline-flex items-center gap-1 rounded-full bg-m3-primary text-white px-3 py-1.5 text-xs font-semibold"
                        >
                          <Video className="w-3.5 h-3.5" />
                          Join
                        </Link>
                      )}
                    </div>
                  );
                })}
              </div>
            </M3Card>
          ))}
        </div>
      )}
    </div>
  );
}
