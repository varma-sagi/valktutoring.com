'use client';

import React, { useState } from 'react';
import {
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Globe,
  Presentation,
  RefreshCw,
} from 'lucide-react';
import type { ParsedMaterialPreview } from '@tutoring/shared';
import { M3Chip } from './m3/M3Primitives';

interface ClassroomMaterialViewerProps {
  material: {
    id: string;
    title: string;
    fileName: string;
    mimeType: string;
    materialKind?: string;
    externalUrl?: string | null;
    preview?: ParsedMaterialPreview | null;
    pageCount?: number;
  };
  currentPage: number;
  zoom: number;
  blobUrl: string | null;
  blobMime?: string;
  loadingPreview?: boolean;
  onSelectPage?: (page: number) => void;
  onDownloadPrivate?: () => void;
}

function columnLabel(index: number): string {
  let label = '';
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

export function ClassroomMaterialViewer({
  material,
  currentPage,
  zoom,
  blobUrl,
  blobMime,
  loadingPreview = false,
  onSelectPage,
  onDownloadPrivate,
}: ClassroomMaterialViewerProps) {
  const [iframeKey, setIframeKey] = useState(0);
  const kind = material.materialKind || material.preview?.kind || (material.mimeType?.startsWith('image/') ? 'IMAGE' : 'PDF');
  const preview = material.preview;

  // 1. LIVE WEBSITE VIEWER (Embedded inside classroom)
  if (kind === 'WEBSITE' || material.externalUrl) {
    const targetUrl = material.externalUrl || preview?.externalUrl || material.fileName;
    return (
      <div className="flex flex-col h-[580px] rounded-m3-lg border border-m3-outline-variant bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-m3-surface-low border-b border-m3-outline-variant/70 text-xs">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Globe className="w-4 h-4 text-m3-primary shrink-0" aria-hidden="true" />
            <span className="font-mono text-[11px] truncate text-m3-on-surface bg-white px-2.5 py-1 rounded-full border border-m3-outline-variant/70 flex-1">
              {targetUrl}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIframeKey((k) => k + 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-m3-outline-variant bg-white hover:bg-m3-surface-container font-semibold"
            >
              <RefreshCw className="w-3 h-3" aria-hidden="true" /> Reload
            </button>
            <a
              href={targetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-m3-primary text-white hover:bg-m3-primary-hover font-semibold"
            >
              <ExternalLink className="w-3 h-3" aria-hidden="true" /> Open Tab
            </a>
          </div>
        </div>
        <iframe
          key={`${material.id}-${iframeKey}`}
          src={targetUrl}
          title={material.title}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"
          referrerPolicy="no-referrer"
          className="w-full flex-1 bg-white"
        />
        <div className="px-3 py-1.5 bg-m3-surface-low border-t border-m3-outline-variant/60 text-[11px] text-m3-on-surface-variant flex items-center justify-between gap-2">
          <span>Interactive website presented inside VALK Classroom.</span>
          <span>If a site blocks embedding, click Open Tab or Share Screen.</span>
        </div>
      </div>
    );
  }

  // 2. HIGH-FIDELITY RENDERED PDF STAGE FOR POWERPOINT & WORD (Preserves 100% of graphics, slides, tables, fonts & layout!)
  if ((kind === 'PPT' || kind === 'WORD') && blobUrl && blobMime === 'application/pdf') {
    const isPpt = kind === 'PPT';
    const totalPages = material.pageCount ?? 1;
    const safePage = Math.max(1, Math.min(totalPages, currentPage));
    return (
      <div className="flex flex-col h-[600px] rounded-m3-lg border border-m3-outline-variant bg-[#F1F3F4] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-white border-b border-m3-outline-variant/70 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {isPpt ? (
              <Presentation className="w-4 h-4 text-[#D93025] shrink-0" aria-hidden="true" />
            ) : (
              <FileText className="w-4 h-4 text-[#1A73E8] shrink-0" aria-hidden="true" />
            )}
            <span className="font-bold text-m3-on-surface truncate">{material.title}</span>
            <M3Chip tone={isPpt ? 'red' : 'blue'}>
              {isPpt ? `Slide ${safePage} / ${totalPages}` : `Page ${safePage} / ${totalPages}`}
            </M3Chip>
            <M3Chip tone="green">Full Visual Fidelity</M3Chip>
          </div>
          {onDownloadPrivate && (
            <button
              type="button"
              onClick={onDownloadPrivate}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-m3-outline-variant hover:bg-m3-surface-container font-semibold shrink-0"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              {isPpt ? 'Download PPT' : 'Download Word'}
            </button>
          )}
        </div>
        <iframe
          key={`${material.id}-page-${safePage}-zoom-${Math.round(zoom * 100)}`}
          src={`${blobUrl}#page=${safePage}&zoom=${Math.round(zoom * 100)}&view=FitH`}
          title={material.title}
          className="w-full flex-1 bg-white"
        />
      </div>
    );
  }

  // Loading indicator while server renders PPT/Word to full-fidelity PDF on first open
  if ((kind === 'PPT' || kind === 'WORD') && loadingPreview) {
    return (
      <div className="h-[580px] rounded-m3-lg border border-m3-outline-variant bg-[#F1F3F4] flex flex-col items-center justify-center gap-2 text-center p-6">
        <RefreshCw className="w-6 h-6 text-m3-primary animate-spin" aria-hidden="true" />
        <div className="text-sm font-bold text-m3-on-surface">Rendering {material.title} with full layout...</div>
        <div className="text-xs text-m3-on-surface-variant">Preserving slides, tables, charts, and formatting.</div>
      </div>
    );
  }

  // 3. POWERPOINT FALLBACK (Zero overflow, clean top-aligned scrolling when LibreOffice isn't present locally)
  if (kind === 'PPT' && preview?.slides && preview.slides.length > 0) {
    const slideIdx = Math.max(0, Math.min(preview.slides.length - 1, currentPage - 1));
    const slide = preview.slides[slideIdx];
    return (
      <div className="flex flex-col h-[580px] rounded-m3-lg border border-m3-outline-variant bg-[#F1F3F4] overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-white border-b border-m3-outline-variant/70 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Presentation className="w-4 h-4 text-[#D93025] shrink-0" aria-hidden="true" />
            <span className="font-bold text-m3-on-surface truncate">{material.title}</span>
            <M3Chip tone="red">Slide {slide.index} / {preview.slides.length}</M3Chip>
          </div>
          {onDownloadPrivate && (
            <button
              type="button"
              onClick={onDownloadPrivate}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-m3-outline-variant hover:bg-m3-surface-container font-semibold shrink-0"
            >
              <Download className="w-3 h-3" aria-hidden="true" /> Download Deck
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <div
            style={{ fontSize: `${Math.max(12, Math.round(14 * zoom))}px` }}
            className="mx-auto w-full max-w-[820px] min-h-[380px] rounded-2xl bg-white shadow-m3-2 border border-m3-outline-variant/70 p-7 sm:p-9 flex flex-col justify-between gap-6 break-words"
          >
            <div className="space-y-4">
              <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-m3-primary">
                <span>Slide {slide.index}</span>
                <span>·</span>
                <span className="truncate max-w-[360px]">{material.fileName}</span>
              </div>
              <h3 className="text-xl sm:text-2xl font-bold text-m3-on-surface leading-snug">
                {slide.title}
              </h3>
              {slide.bullets.length > 0 && (
                <ul className="space-y-2 pt-1 text-m3-on-surface-variant list-disc pl-6">
                  {slide.bullets.map((line, i) => (
                    <li key={i} className="leading-relaxed break-words">{line}</li>
                  ))}
                </ul>
              )}
              {preview.note && <p className="text-xs text-m3-tertiary pt-2">{preview.note}</p>}
            </div>
            <div className="pt-3 border-t border-m3-outline-variant/50 flex items-center justify-between text-[11px] text-m3-on-surface-variant">
              <span>VALK Classroom Slide View</span>
              <span>{slide.index} / {preview.slides.length}</span>
            </div>
          </div>
        </div>

        {preview.slides.length > 1 && onSelectPage && (
          <div className="flex items-center gap-2 px-3 py-2 bg-white border-t border-m3-outline-variant/70 overflow-x-auto text-[11px] shrink-0">
            {preview.slides.map((s) => (
              <button
                key={s.index}
                type="button"
                onClick={() => onSelectPage(s.index)}
                className={`px-3 py-1.5 rounded-lg border font-semibold shrink-0 max-w-[160px] truncate transition ${
                  s.index === slide.index
                    ? 'bg-m3-primary text-white border-m3-primary'
                    : 'bg-m3-surface-low text-m3-on-surface-variant border-m3-outline-variant'
                }`}
              >
                {s.index}. {s.title}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // 4. WORD FALLBACK (Zero overflow, top-aligned scrollable paper sheet)
  if (kind === 'WORD' && preview?.paragraphs) {
    const perPage = 18;
    const totalPages = Math.max(1, Math.ceil(preview.paragraphs.length / perPage));
    const safePage = Math.max(1, Math.min(totalPages, currentPage));
    const slice = preview.paragraphs.slice((safePage - 1) * perPage, safePage * perPage);

    return (
      <div className="flex flex-col h-[580px] rounded-m3-lg border border-m3-outline-variant bg-[#F1F3F4] overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-white border-b border-m3-outline-variant/70 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-[#1A73E8] shrink-0" aria-hidden="true" />
            <span className="font-bold text-m3-on-surface truncate">{material.title}</span>
            <M3Chip tone="blue">Word Doc · Page {safePage} / {totalPages}</M3Chip>
          </div>
          {onDownloadPrivate && (
            <button
              type="button"
              onClick={onDownloadPrivate}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-m3-outline-variant hover:bg-m3-surface-container font-semibold shrink-0"
            >
              <Download className="w-3 h-3" aria-hidden="true" /> Download Doc
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <article
            style={{ fontSize: `${Math.max(12, Math.round(14 * zoom))}px` }}
            className="mx-auto w-full max-w-[780px] rounded-xl bg-white shadow-m3-1 border border-m3-outline-variant/70 p-7 sm:p-9 space-y-3 text-m3-on-surface leading-relaxed break-words"
          >
            {slice.map((para, idx) => (
              <p key={idx} className={idx === 0 && safePage === 1 ? 'text-lg font-bold text-m3-on-surface' : ''}>
                {para}
              </p>
            ))}
            {preview.note && <p className="text-xs text-m3-tertiary pt-3">{preview.note}</p>}
          </article>
        </div>
      </div>
    );
  }

  // 5. EXCEL (XLS / XLSX / CSV) SPREADSHEET VIEWER
  if (kind === 'EXCEL' && preview?.sheets && preview.sheets.length > 0) {
    const sheetIdx = Math.max(0, Math.min(preview.sheets.length - 1, currentPage - 1));
    const sheet = preview.sheets[sheetIdx];
    const maxCols = Math.max(1, ...sheet.rows.map((r) => r.length));

    return (
      <div className="flex flex-col h-[580px] rounded-m3-lg border border-m3-outline-variant bg-white overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-m3-surface-low border-b border-m3-outline-variant/70 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileSpreadsheet className="w-4 h-4 text-[#1E8E3E] shrink-0" aria-hidden="true" />
            <span className="font-bold text-m3-on-surface truncate">{material.title}</span>
            <M3Chip tone="green">{sheet.name}</M3Chip>
          </div>
          {onDownloadPrivate && (
            <button
              type="button"
              onClick={onDownloadPrivate}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-m3-outline-variant bg-white hover:bg-m3-surface-container font-semibold shrink-0"
            >
              <Download className="w-3 h-3" aria-hidden="true" /> Download Sheet
            </button>
          )}
        </div>

        <div className="flex-1 overflow-auto">
          <table
            style={{ fontSize: `${Math.max(10, Math.round(12 * zoom))}px` }}
            className="w-full border-collapse text-left"
          >
            <thead className="sticky top-0 bg-m3-surface-container text-m3-on-surface-variant font-mono">
              <tr>
                <th className="border border-m3-outline-variant/80 px-2 py-1.5 text-center w-10 bg-m3-surface-high">#</th>
                {Array.from({ length: maxCols }).map((_, ci) => (
                  <th key={ci} className="border border-m3-outline-variant/80 px-3 py-1.5 font-semibold whitespace-nowrap">
                    {columnLabel(ci)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sheet.rows.map((row, ri) => (
                <tr key={ri} className={ri === 0 ? 'bg-m3-secondary-container-soft/45 font-semibold' : 'hover:bg-m3-surface-low'}>
                  <td className="border border-m3-outline-variant/70 px-2 py-1.5 text-center font-mono text-m3-on-surface-variant bg-m3-surface-low">
                    {ri + 1}
                  </td>
                  {Array.from({ length: maxCols }).map((_, ci) => (
                    <td key={ci} className="border border-m3-outline-variant/70 px-3 py-1.5 text-m3-on-surface whitespace-nowrap">
                      {row[ci] ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {preview.note && <p className="p-3 text-xs text-m3-tertiary">{preview.note}</p>}
        </div>

        {preview.sheets.length > 1 && onSelectPage && (
          <div className="flex items-center gap-1.5 px-3 py-2 bg-m3-surface-low border-t border-m3-outline-variant/70 overflow-x-auto text-xs shrink-0">
            {preview.sheets.map((sh, i) => (
              <button
                key={sh.name}
                type="button"
                onClick={() => onSelectPage(i + 1)}
                className={`px-3 py-1 rounded-full font-semibold border transition ${
                  i === sheetIdx
                    ? 'bg-m3-secondary text-white border-m3-secondary'
                    : 'bg-white text-m3-on-surface-variant border-m3-outline-variant'
                }`}
              >
                {sh.name}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // 6. PDF & IMAGES (Private Authenticated Blob Stream)
  return (
    <div className="h-[580px] rounded-m3-lg border border-m3-outline-variant bg-[#F1F3F4] overflow-auto flex items-center justify-center p-3">
      {blobUrl ? (
        material.mimeType === 'application/pdf' ? (
          <iframe
            key={`${material.id}-pdf-${currentPage}-${Math.round(zoom * 100)}`}
            src={`${blobUrl}#page=${currentPage}&zoom=${Math.round(zoom * 100)}&view=FitH`}
            title={material.title || 'Presentation PDF'}
            className="w-full h-full rounded bg-white"
          />
        ) : (
          <img
            src={blobUrl}
            alt={material.title || 'Presentation image'}
            style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
            className="max-h-full max-w-full object-contain transition-transform"
          />
        )
      ) : (
        <div className="text-xs text-m3-on-surface-variant">Loading private presentation material...</div>
      )}
    </div>
  );
}
