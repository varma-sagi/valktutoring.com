'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Calendar, FileText, Globe2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatTimeZoneLabel } from '@tutoring/shared';
import { M3Alert, M3Card, M3Chip, M3LoadingCards } from '@/components/m3/M3Primitives';

export default function ApplicantStatusPage() {
  const params = useParams<{ token: string }>();
  const [data, setData] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!params?.token) return;
    apiFetch(`/api/v1/public/teacher-eoi/${params.token}`)
      .then(setData)
      .catch((err) => setError(err.message));
  }, [params?.token]);

  if (error) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12">
        <M3Alert tone="error">{error}</M3Alert>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12">
        <M3LoadingCards count={1} />
      </div>
    );
  }

  const { application, interviews, documents } = data;
  return (
    <div className="max-w-2xl mx-auto px-4 py-10 space-y-5">
      <M3Card variant="elevated" accent="blue">
        <div className="p-6 sm:p-8 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-m3-on-surface">Applicant Status Tracker</h1>
              <div className="mt-1 font-semibold text-m3-on-surface">{application.full_name}</div>
              <div className="text-xs text-m3-on-surface-variant flex items-center gap-1.5 mt-0.5">
                <Globe2 className="w-3.5 h-3.5 text-m3-primary" aria-hidden="true" />
                {application.applicant_email} · {formatTimeZoneLabel(application.iana_time_zone)}
              </div>
            </div>
            <M3Chip tone="blue" className="text-xs px-3 py-1">
              {application.stage}
            </M3Chip>
          </div>

          {application.clarification_requested_note && (
            <M3Alert tone="warning">
              <strong>Clarification Requested:</strong> {application.clarification_requested_note}
            </M3Alert>
          )}

          <div className="space-y-2">
            <h2 className="text-sm font-bold text-m3-on-surface flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-m3-primary" aria-hidden="true" />
              Scheduled Interviews
            </h2>
            {interviews.length === 0 ? (
              <p className="text-xs text-m3-on-surface-variant">No interviews scheduled yet.</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {interviews.map((iv: any) => (
                  <li key={iv.round_number} className="p-3 rounded-m3-md bg-m3-surface-low border border-m3-outline-variant/70 flex items-center justify-between">
                    <span className="font-semibold">Round {iv.round_number}</span>
                    <M3Chip tone={iv.status === 'APPROVED' ? 'green' : 'blue'}>{iv.status}</M3Chip>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-2">
            <h2 className="text-sm font-bold text-m3-on-surface flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-m3-secondary" aria-hidden="true" />
              Uploaded Documents ({documents.length})
            </h2>
            <ul className="space-y-1.5 text-xs text-m3-on-surface-variant">
              {documents.map((d: any) => (
                <li key={d.id} className="p-2.5 rounded-m3-md bg-m3-surface-low border border-m3-outline-variant/60">
                  {d.file_name} ({Math.max(1, Math.round(d.size_bytes / 1024))} KB)
                </li>
              ))}
              {documents.length === 0 && <li>No documents uploaded yet.</li>}
            </ul>
          </div>
        </div>
      </M3Card>
    </div>
  );
}
