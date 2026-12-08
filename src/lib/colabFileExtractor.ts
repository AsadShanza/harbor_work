import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const MAX_COLAB_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export const SUPPORTED_COLAB_EXTENSIONS = [
  '.docx',
  '.txt',
  '.md',
  '.pdf',
  '.ipynb',
  '.json',
  '.ipynb.json',
] as const;

export type ColabExtractedFile =
  | {
      kind: 'text';
      extension: '.docx' | '.txt' | '.md' | '.pdf';
      fileName: string;
      fileSize: number;
      extractedText: string;
    }
  | {
      kind: 'ipynb';
      extension: '.ipynb';
      fileName: string;
      fileSize: number;
      cellsText: string;
      prettyJson: string;
      cellCount: number;
    };

const UNSUPPORTED_BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
  '.mp3',
  '.wav',
  '.m4a',
  '.ogg',
  '.flac',
  '.mp4',
  '.mov',
  '.avi',
  '.mkv',
  '.webm',
  '.exe',
  '.apk',
  '.dmg',
  '.iso',
  '.rar',
  '.7z',
  '.tar',
  '.gz',
]);

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileExtension(fileName: string): string {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.ipynb.json')) return '.ipynb.json';
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx === -1) return '';
  return lower.slice(dotIdx);
}

function normalizeMimeType(mimeType: string | undefined): string {
  return (mimeType || '').toLowerCase().split(';')[0].trim();
}

function normalizeNotebookSource(source: unknown): string {
  if (Array.isArray(source)) {
    return source.map((part) => String(part ?? '')).join('');
  }
  if (typeof source === 'string') {
    return source;
  }
  return '';
}

function parseNotebookJson(rawText: string): {
  cellsText: string;
  prettyJson: string;
  cellCount: number;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('This file could not be read as JSON.');
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    !Array.isArray((parsed as { cells?: unknown }).cells)
  ) {
    throw new Error('This JSON file is not a Colab notebook.');
  }

  const rawCells = (parsed as { cells: unknown[] }).cells;
  const formattedCells: string[] = [];

  rawCells.forEach((cell, index) => {
    if (!cell || typeof cell !== 'object') return;
    const cellType = String(
      (cell as { cell_type?: unknown }).cell_type || 'cell'
    ).toLowerCase();
    const text = normalizeNotebookSource(
      (cell as { source?: unknown }).source
    ).trim();
    if (!text) return;

    if (cellType === 'markdown' || cellType === 'code') {
      const label = cellType === 'markdown' ? 'Markdown' : 'Code';
      formattedCells.push(`# [${label} Cell ${index + 1}]\n${text}`);
    } else {
      formattedCells.push(`# [Cell ${index + 1}]\n${text}`);
    }
  });

  const cellsText = formattedCells.join('\n\n').trim();
  const prettyJson = JSON.stringify(parsed, null, 2);

  if (!cellsText && !prettyJson.trim()) {
    throw new Error('This notebook file has no content to extract.');
  }

  return {
    cellsText:
      cellsText ||
      'No non-empty code or markdown cells found. Switch to "Keep full notebook JSON" to inspect notebook metadata.',
    prettyJson,
    cellCount: formattedCells.length,
  };
}

async function extractPdfText(arrayBuffer: ArrayBuffer): Promise<string> {
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
    });
    const pdf = await loadingTask.promise;

    try {
      const pagesText: string[] = [];

      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const textContent = await page.getTextContent();
        const lineParts: string[] = [];

        for (const item of textContent.items) {
          if (typeof item === 'object' && item !== null && 'str' in item) {
            const str = String((item as { str: unknown }).str ?? '');
            const hasEol =
              'hasEOL' in item && Boolean((item as { hasEOL?: unknown }).hasEOL);
            lineParts.push(str);
            lineParts.push(hasEol ? '\n' : ' ');
          }
        }

        const pageStr = lineParts
          .join('')
          .replace(/[ \t]+\n/g, '\n')
          .replace(/ {2,}/g, ' ')
          .trim();

        if (pageStr) {
          pagesText.push(pageStr);
        }
      }

      const fullText = pagesText.join('\n\n').trim();
      if (!fullText) {
        throw new Error(
          'No selectable text was found in this PDF. It appears to be a scanned or image-based PDF.'
        );
      }
      return fullText;
    } finally {
      await loadingTask.destroy();
    }
  } catch (err) {
    if (
      err instanceof Error &&
      err.message.includes('No selectable text was found')
    ) {
      throw err;
    }
    throw new Error(
      err instanceof Error
        ? `Could not read PDF file: ${err.message}`
        : 'Could not read PDF file.'
    );
  }
}

async function extractDocxText(arrayBuffer: ArrayBuffer): Promise<string> {
  let result: { value: string };
  try {
    result = await mammoth.extractRawText({ arrayBuffer });
  } catch (err) {
    throw new Error(
      err instanceof Error
        ? `Could not read Word (.docx) file: ${err.message}`
        : 'Could not read Word (.docx) file.'
    );
  }

  const text = (result.value || '').trim();
  if (!text) {
    throw new Error(
      'No readable text was found inside this Word (.docx) document.'
    );
  }
  return text;
}

function hasPdfSignature(bytes: Uint8Array): boolean {
  // "%PDF-"
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function hasZipSignature(bytes: Uint8Array): boolean {
  // "PK\x03\x04"
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

function containsBinaryNullBytes(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

export async function extractTextFromColabFile(
  file: File
): Promise<ColabExtractedFile> {
  if (file.size === 0) {
    throw new Error('The selected file is empty.');
  }

  if (file.size > MAX_COLAB_FILE_BYTES) {
    throw new Error(
      `File is too large (${formatFileSize(file.size)}). Maximum allowed size is 10 MB.`
    );
  }

  const ext = getFileExtension(file.name);
  const mime = normalizeMimeType(file.type);
  const isNotebookOrJsonExt =
    ext === '.ipynb' || ext === '.json' || ext === '.ipynb.json';
  const isNotebookOrJsonMime =
    mime === 'application/json' || mime === 'application/x-ipynb+json';

  if (ext === '.doc') {
    throw new Error(
      'Legacy .doc files are not supported. Save or download the document as .docx and try again.'
    );
  }

  if (ext === '.gdoc') {
    throw new Error(
      'Google Docs files cannot be attached directly. In Google Docs use File > Download > Microsoft Word (.docx), then attach it here.'
    );
  }

  // Reject clear non-text/media files upfront unless extension is one of the supported formats
  if (
    !isNotebookOrJsonExt &&
    ext !== '.docx' &&
    ext !== '.pdf' &&
    ext !== '.txt' &&
    ext !== '.md' &&
    (UNSUPPORTED_BINARY_EXTENSIONS.has(ext) ||
      mime.startsWith('image/') ||
      mime.startsWith('audio/') ||
      mime.startsWith('video/'))
  ) {
    const label = ext || mime || file.name;
    throw new Error(
      `Wrong file type (${label}). Supported formats: .docx, .txt, .md, .pdf, .ipynb, .json, and .ipynb.json.`
    );
  }

  // 1. JSON / Notebook (.ipynb, .json, .ipynb.json, or JSON MIME) -> always validate via JSON.parse + cells check
  if (isNotebookOrJsonExt || isNotebookOrJsonMime) {
    const rawJson = await file.text();
    if (!rawJson.trim()) {
      throw new Error('The selected file is empty.');
    }
    const parsed = parseNotebookJson(rawJson);
    return {
      kind: 'ipynb',
      extension: '.ipynb',
      fileName: file.name,
      fileSize: file.size,
      cellsText: parsed.cellsText,
      prettyJson: parsed.prettyJson,
      cellCount: parsed.cellCount,
    };
  }

  // 2. Explicit PDF extension or MIME
  if (ext === '.pdf' || mime === 'application/pdf') {
    const arrayBuffer = await file.arrayBuffer();
    const text = await extractPdfText(arrayBuffer);
    return {
      kind: 'text',
      extension: '.pdf',
      fileName: file.name,
      fileSize: file.size,
      extractedText: text,
    };
  }

  // 3. Explicit Word (.docx) extension or MIME
  if (
    ext === '.docx' ||
    mime ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const arrayBuffer = await file.arrayBuffer();
    const text = await extractDocxText(arrayBuffer);
    return {
      kind: 'text',
      extension: '.docx',
      fileName: file.name,
      fileSize: file.size,
      extractedText: text,
    };
  }

  // 4. Explicit plain text / Markdown extension
  if (ext === '.txt' || ext === '.md' || mime === 'text/markdown') {
    const rawText = await file.text();
    const trimmed = rawText.trim();
    if (!trimmed) {
      throw new Error(`The selected ${ext || 'text'} file is empty.`);
    }

    // Even if an Android picker renamed or typed a notebook as text/plain or .txt, detect notebook JSON by content if it parses cleanly
    if (trimmed.startsWith('{')) {
      try {
        const candidate = JSON.parse(trimmed);
        if (
          candidate &&
          typeof candidate === 'object' &&
          !Array.isArray(candidate) &&
          Array.isArray((candidate as { cells?: unknown }).cells)
        ) {
          const parsed = parseNotebookJson(trimmed);
          return {
            kind: 'ipynb',
            extension: '.ipynb',
            fileName: file.name,
            fileSize: file.size,
            cellsText: parsed.cellsText,
            prettyJson: parsed.prettyJson,
            cellCount: parsed.cellCount,
          };
        }
      } catch {
        // Not valid JSON; treat as regular plain text below
      }
    }

    return {
      kind: 'text',
      extension: ext === '.md' ? '.md' : '.txt',
      fileName: file.name,
      fileSize: file.size,
      extractedText: trimmed,
    };
  }

  // 5. Empty or unknown MIME type / unknown or missing extension (common on Android): decide by content
  const headerBytes = new Uint8Array(
    await file.slice(0, 4096).arrayBuffer()
  );

  if (hasPdfSignature(headerBytes)) {
    const arrayBuffer = await file.arrayBuffer();
    const text = await extractPdfText(arrayBuffer);
    return {
      kind: 'text',
      extension: '.pdf',
      fileName: file.name,
      fileSize: file.size,
      extractedText: text,
    };
  }

  if (hasZipSignature(headerBytes)) {
    const arrayBuffer = await file.arrayBuffer();
    try {
      const text = await extractDocxText(arrayBuffer);
      return {
        kind: 'text',
        extension: '.docx',
        fileName: file.name,
        fileSize: file.size,
        extractedText: text,
      };
    } catch {
      throw new Error(
        `Wrong file type (${ext || mime || 'ZIP archive'}). Please attach a .docx, .txt, .md, .pdf, .ipynb, or .ipynb.json file.`
      );
    }
  }

  if (containsBinaryNullBytes(headerBytes)) {
    const label = ext || mime || 'binary file';
    throw new Error(
      `Wrong file type (${label}). Only text-based documents (.docx, .txt, .md, .pdf) and notebooks (.ipynb, .ipynb.json) are supported.`
    );
  }

  // Read remaining content as UTF-8 text and decide whether it is JSON/notebook or plain text
  const textContent = await file.text();
  const trimmed = textContent.trim();
  if (!trimmed) {
    throw new Error('The selected file is empty.');
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = parseNotebookJson(trimmed);
    return {
      kind: 'ipynb',
      extension: '.ipynb',
      fileName: file.name,
      fileSize: file.size,
      cellsText: parsed.cellsText,
      prettyJson: parsed.prettyJson,
      cellCount: parsed.cellCount,
    };
  }

  return {
    kind: 'text',
    extension: '.txt',
    fileName: file.name,
    fileSize: file.size,
    extractedText: trimmed,
  };
}
