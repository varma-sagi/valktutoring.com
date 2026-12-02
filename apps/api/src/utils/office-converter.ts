import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

let cachedSofficeBin: string | null | undefined;

async function findSofficeBinary(): Promise<string | null> {
  if (cachedSofficeBin !== undefined) return cachedSofficeBin;
  const candidates = [
    process.env.LIBREOFFICE_BIN,
    'soffice',
    'libreoffice',
    '/usr/bin/soffice',
    '/usr/bin/libreoffice',
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
  ].filter(Boolean) as string[];

  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['--version'], { timeout: 5000 });
      cachedSofficeBin = bin;
      return bin;
    } catch {
      // try next candidate
    }
  }
  cachedSofficeBin = null;
  return null;
}

export function countPdfPages(pdfBuffer: Buffer): number {
  const latin = pdfBuffer.toString('latin1');
  // Match leaf /Type /Page dictionaries (excluding /Type /Pages)
  const matches = latin.match(/\/Type\s*\/Page\b(?!s)/g);
  return Math.max(1, matches?.length ?? 1);
}

/**
 * Converts PPT/PPTX/DOC/DOCX/XLS/XLSX to a print-exact PDF using headless LibreOffice.
 * Returns null cleanly if LibreOffice is not installed in the current environment.
 */
export async function convertOfficeToPdf(
  content: Buffer,
  originalFileName: string
): Promise<{ pdfBuffer: Buffer; pageCount: number } | null> {
  const bin = await findSofficeBinary();
  if (!bin) return null;

  const jobId = crypto.randomUUID();
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'valk-lo-'));
  const profileDir = path.join(workDir, 'profile');
  const ext = path.extname(originalFileName).replace(/[^a-zA-Z0-9.]/g, '') || '.pptx';
  const inputPath = path.join(workDir, `input-${jobId}${ext}`);
  const expectedPdfPath = path.join(workDir, `input-${jobId}.pdf`);

  try {
    await fs.mkdir(profileDir, { recursive: true });
    await fs.writeFile(inputPath, content);

    await execFileAsync(
      bin,
      [
        '--headless',
        '--nologo',
        '--nodefault',
        '--nofirststartwizard',
        `-env:UserInstallation=file://${profileDir}`,
        '--convert-to',
        'pdf',
        '--outdir',
        workDir,
        inputPath,
      ],
      { timeout: 60_000, maxBuffer: 10 * 1024 * 1024 }
    );

    const pdfBuffer = await fs.readFile(expectedPdfPath);
    if (pdfBuffer.byteLength === 0) return null;
    return {
      pdfBuffer,
      pageCount: countPdfPages(pdfBuffer),
    };
  } catch {
    return null;
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
