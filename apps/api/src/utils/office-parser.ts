import zlib from 'node:zlib';
import type { MaterialKind, ParsedMaterialPreview, ParsedSheet, ParsedSlide } from '@tutoring/shared';

const MAX_ZIP_ENTRIES = 250;
const MAX_TOTAL_UNCOMPRESSED = 20 * 1024 * 1024; // 20 MB zip-bomb guard

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * Pure-Node ZIP archive reader (supports Stored method 0 & Deflate method 8)
 * with strict entry-count and decompressed-size limits to prevent zip bombs.
 */
function extractZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  // Locate End of Central Directory (EOCD) signature 0x06054b50 scanning backwards
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return entries;

  const totalEntries = Math.min(buf.readUInt16LE(eocdOffset + 10), MAX_ZIP_ENTRIES);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries && cdOffset + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(cdOffset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(cdOffset + 10);
    const compSize = buf.readUInt32LE(cdOffset + 20);
    const uncompSize = buf.readUInt32LE(cdOffset + 24);
    const nameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);
    const fileName = buf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');

    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (fileName.endsWith('/') || uncompSize > MAX_TOTAL_UNCOMPRESSED) continue;
    if (totalUncompressed + uncompSize > MAX_TOTAL_UNCOMPRESSED) break;

    if (localHeaderOffset + 30 > buf.length) continue;
    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > buf.length) continue;

    const compressed = buf.subarray(dataStart, dataStart + compSize);
    try {
      const data = method === 0 ? compressed : method === 8 ? zlib.inflateRawSync(compressed) : null;
      if (data) {
        totalUncompressed += data.byteLength;
        entries.set(fileName, data);
      }
    } catch {
      // Skip malformed entry
    }
  }
  return entries;
}

function parsePptx(buf: Buffer): { preview: ParsedMaterialPreview; pageCount: number } {
  const entries = extractZipEntries(buf);
  const slideKeys = Array.from(entries.keys())
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      return na - nb;
    });

  if (slideKeys.length === 0) {
    return {
      preview: {
        kind: 'PPT',
        slides: [
          {
            index: 1,
            title: 'PowerPoint Presentation',
            bullets: [
              'File uploaded privately. For full slide-by-slide rendering, upload a .pptx deck or download the file to view locally.',
            ],
          },
        ],
        note: 'Legacy .ppt or non-text slide deck detected — stored privately for download and review.',
      },
      pageCount: 1,
    };
  }

  const slides: ParsedSlide[] = slideKeys.map((key, idx) => {
    const xml = entries.get(key)!.toString('utf8');
    const paragraphs: string[] = [];
    const pMatches = xml.match(/<a:p\b[\s\S]*?<\/a:p>/g) ?? [];
    for (const p of pMatches) {
      const texts: string[] = [];
      const tRegex = /<a:t[^>]*>([\s\S]*?)<\/a:t>/g;
      let m: RegExpExecArray | null;
      while ((m = tRegex.exec(p)) !== null) {
        texts.push(decodeXmlEntities(m[1]));
      }
      const line = texts.join('').trim();
      if (line) paragraphs.push(line);
    }
    const title = paragraphs[0] ?? `Slide ${idx + 1}`;
    const bullets = paragraphs.slice(1);
    return { index: idx + 1, title, bullets };
  });

  return {
    preview: { kind: 'PPT', slides },
    pageCount: Math.max(1, slides.length),
  };
}

function parseDocx(buf: Buffer): { preview: ParsedMaterialPreview; pageCount: number } {
  const entries = extractZipEntries(buf);
  const docBuf = entries.get('word/document.xml');
  if (!docBuf) {
    return {
      preview: {
        kind: 'WORD',
        paragraphs: [
          'Word document uploaded privately. For full formatted in-app preview, upload .docx format or use the Download button.',
        ],
        note: 'Legacy binary .doc file stored privately.',
      },
      pageCount: 1,
    };
  }

  const xml = docBuf.toString('utf8');
  const paragraphs: string[] = [];
  const pMatches = xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? [];
  for (const p of pMatches) {
    const texts: string[] = [];
    const tRegex = /<w:t[^>]*>([\s\S]*?)<\/w:t>/g;
    let m: RegExpExecArray | null;
    while ((m = tRegex.exec(p)) !== null) {
      texts.push(decodeXmlEntities(m[1]));
    }
    const line = texts.join('').trim();
    if (line) paragraphs.push(line);
  }

  const pageCount = Math.max(1, Math.ceil(paragraphs.length / 18));
  return {
    preview: {
      kind: 'WORD',
      paragraphs: paragraphs.length > 0 ? paragraphs : ['(Empty Word document)'],
    },
    pageCount,
  };
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function parseXlsx(buf: Buffer, fallbackName: string): { preview: ParsedMaterialPreview; pageCount: number } {
  const entries = extractZipEntries(buf);
  const sheetKeys = Array.from(entries.keys())
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/sheet(\d+)\.xml/i)?.[1] ?? 0);
      const nb = Number(b.match(/sheet(\d+)\.xml/i)?.[1] ?? 0);
      return na - nb;
    });

  if (sheetKeys.length === 0) {
    return {
      preview: {
        kind: 'EXCEL',
        sheets: [{ name: fallbackName, rows: [['Spreadsheet uploaded privately. Upload .xlsx or .csv for live in-app grid rendering.']] }],
        note: 'Legacy binary .xls file stored privately.',
      },
      pageCount: 1,
    };
  }

  // Parse shared strings
  const sharedStrings: string[] = [];
  const ssBuf = entries.get('xl/sharedStrings.xml');
  if (ssBuf) {
    const ssXml = ssBuf.toString('utf8');
    const siMatches = ssXml.match(/<si\b[\s\S]*?<\/si>/g) ?? [];
    for (const si of siMatches) {
      const parts: string[] = [];
      const tRegex = /<t[^>]*>([\s\S]*?)<\/t>/g;
      let m: RegExpExecArray | null;
      while ((m = tRegex.exec(si)) !== null) {
        parts.push(decodeXmlEntities(m[1]));
      }
      sharedStrings.push(parts.join(''));
    }
  }

  // Parse sheet names from workbook.xml
  const sheetNames: string[] = [];
  const wbBuf = entries.get('xl/workbook.xml');
  if (wbBuf) {
    const wbXml = wbBuf.toString('utf8');
    const sRegex = /<sheet\b[^>]*name="([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = sRegex.exec(wbXml)) !== null) {
      sheetNames.push(decodeXmlEntities(m[1]));
    }
  }

  const sheets: ParsedSheet[] = sheetKeys.slice(0, 15).map((key, idx) => {
    const xml = entries.get(key)!.toString('utf8');
    const rows: string[][] = [];
    const rowMatches = xml.match(/<row\b[\s\S]*?<\/row>/g) ?? [];
    for (const rowXml of rowMatches.slice(0, 200)) {
      const cells: string[] = [];
      const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
      let cm: RegExpExecArray | null;
      while ((cm = cellRegex.exec(rowXml)) !== null) {
        const attrs = cm[1];
        const inner = cm[2];
        const refMatch = attrs.match(/r="([A-Z]+)\d+"/);
        const typeMatch = attrs.match(/t="([^"]+)"/);
        const colIdx = refMatch ? colLettersToIndex(refMatch[1]) : cells.length;
        const type = typeMatch?.[1] ?? '';

        let val = '';
        if (type === 'inlineStr') {
          const tMatch = inner.match(/<t[^>]*>([\s\S]*?)<\/t>/);
          val = tMatch ? decodeXmlEntities(tMatch[1]) : '';
        } else {
          const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
          const raw = vMatch ? vMatch[1] : '';
          val = type === 's' ? (sharedStrings[Number(raw)] ?? raw) : decodeXmlEntities(raw);
        }
        while (cells.length < colIdx) cells.push('');
        cells[colIdx] = val;
      }
      if (cells.some((c) => c !== '')) rows.push(cells);
    }
    return {
      name: sheetNames[idx] ?? `Sheet ${idx + 1}`,
      rows: rows.length > 0 ? rows : [['(Empty sheet)']],
    };
  });

  return {
    preview: { kind: 'EXCEL', sheets },
    pageCount: Math.max(1, sheets.length),
  };
}

function parseCsv(buf: Buffer, fileName: string): { preview: ParsedMaterialPreview; pageCount: number } {
  const text = buf.toString('utf8').replace(/\r\n/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= 200) break;
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }

  return {
    preview: { kind: 'EXCEL', sheets: [{ name: fileName, rows: rows.length > 0 ? rows : [['(Empty CSV)']] }] },
    pageCount: 1,
  };
}

export function detectMaterialKind(mimeType: string, fileName: string): MaterialKind {
  const lower = fileName.toLowerCase();
  if (mimeType === 'text/x-uri') return 'WEBSITE';
  if (mimeType.startsWith('image/')) return 'IMAGE';
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) return 'PDF';
  if (
    mimeType.includes('presentation') ||
    mimeType.includes('powerpoint') ||
    lower.endsWith('.pptx') ||
    lower.endsWith('.ppt')
  ) {
    return 'PPT';
  }
  if (
    mimeType.includes('wordprocessing') ||
    mimeType === 'application/msword' ||
    lower.endsWith('.docx') ||
    lower.endsWith('.doc')
  ) {
    return 'WORD';
  }
  if (
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel') ||
    mimeType === 'text/csv' ||
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.csv')
  ) {
    return 'EXCEL';
  }
  return 'PDF';
}

export function parseClassroomMaterial(
  mimeType: string,
  fileName: string,
  content: Buffer,
  requestedPageCount: number
): { materialKind: MaterialKind; preview: ParsedMaterialPreview | null; pageCount: number } {
  const materialKind = detectMaterialKind(mimeType, fileName);

  if (materialKind === 'PPT') {
    const parsed = parsePptx(content);
    return { materialKind, preview: parsed.preview, pageCount: parsed.pageCount };
  }
  if (materialKind === 'WORD') {
    const parsed = parseDocx(content);
    return { materialKind, preview: parsed.preview, pageCount: parsed.pageCount };
  }
  if (materialKind === 'EXCEL') {
    const parsed =
      mimeType === 'text/csv' || fileName.toLowerCase().endsWith('.csv')
        ? parseCsv(content, fileName)
        : parseXlsx(content, fileName);
    return { materialKind, preview: parsed.preview, pageCount: parsed.pageCount };
  }

  return {
    materialKind,
    preview: null,
    pageCount: Math.max(1, requestedPageCount),
  };
}
