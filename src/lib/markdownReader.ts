import { SCHEMA_LIMITS } from '../types';

export const MAX_MARKDOWN_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export interface LoadedMarkdownFile {
  fileName: string;
  fileSize: number;
  content: string;
}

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
  '.pdf',
  '.docx',
  '.doc',
  '.xlsx',
  '.pptx',
  '.zip',
  '.rar',
  '.7z',
  '.tar',
  '.gz',
  '.exe',
  '.apk',
  '.dmg',
  '.iso',
]);

export function formatMarkdownFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getExtension(fileName: string): string {
  const lower = fileName.trim().toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx === -1) return '';
  return lower.slice(dotIdx);
}

function hasPdfSignature(bytes: Uint8Array): boolean {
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

/**
 * Reads a Markdown/plain-text file purely on the client side.
 * Decides by file content (especially when Android pickers report an empty MIME type)
 * rather than relying on extension or MIME type alone.
 */
export async function readMarkdownFile(
  file: File
): Promise<LoadedMarkdownFile> {
  if (file.size === 0) {
    throw new Error('The selected file is empty.');
  }

  if (file.size > MAX_MARKDOWN_FILE_BYTES) {
    throw new Error(
      `File is too large (${formatMarkdownFileSize(file.size)}). Maximum allowed size is 10 MB.`
    );
  }

  const ext = getExtension(file.name);
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();

  if (
    ext !== '.md' &&
    ext !== '.markdown' &&
    ext !== '.txt' &&
    (UNSUPPORTED_BINARY_EXTENSIONS.has(ext) ||
      mime.startsWith('image/') ||
      mime.startsWith('audio/') ||
      mime.startsWith('video/') ||
      mime === 'application/pdf')
  ) {
    const label = ext || mime || file.name;
    throw new Error(
      `Unsupported file type (${label}). Please choose a readable Markdown (.md, .markdown) or plain text (.txt) file.`
    );
  }

  // Inspect leading bytes first so binary files disguised with .md/.txt or empty MIME fail clearly
  const headerBytes = new Uint8Array(
    await file.slice(0, 4096).arrayBuffer()
  );

  if (hasPdfSignature(headerBytes)) {
    throw new Error(
      'This file contains binary PDF data, not Markdown text. Attach PDFs in the Colab Notebook Prompt section above instead.'
    );
  }

  if (hasZipSignature(headerBytes)) {
    throw new Error(
      'This file is a compressed archive / Word (.docx) binary file, not Markdown text.'
    );
  }

  if (containsBinaryNullBytes(headerBytes)) {
    throw new Error(
      'This file appears to be binary or encoded and cannot be read as Markdown text.'
    );
  }

  let decoded: string;
  try {
    const buffer = await file.arrayBuffer();
    const decoder = new TextDecoder('utf-8', { fatal: false });
    decoded = decoder.decode(buffer);
  } catch {
    throw new Error('Could not read the selected file on this device.');
  }

  // Strip optional UTF-8 BOM
  const cleanText = decoded.replace(/^\uFEFF/, '');
  if (!cleanText.trim()) {
    throw new Error('The selected file contains no readable text.');
  }

  // Detect high density of replacement characters (indicating binary/unreadable encoding)
  const sample = cleanText.slice(0, 2000);
  const replacementMatches = sample.match(/\uFFFD/g)?.length ?? 0;
  if (replacementMatches > 10 && replacementMatches / sample.length > 0.05) {
    throw new Error(
      'This file is not readable UTF-8 text or Markdown.'
    );
  }

  return {
    fileName: file.name,
    fileSize: file.size,
    content: cleanText,
  };
}

/**
 * Strips Markdown & GFM syntax into clean, readable plain text.
 */
export function stripMarkdownFormatting(markdown: string): string {
  if (!markdown) return '';

  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const outLines: string[] = [];
  let inCodeFence = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    // Fenced code blocks (``` or ~~~) -> strip fence markers, keep code lines
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }

    if (inCodeFence) {
      outLines.push(rawLine);
      continue;
    }

    // Horizontal rules
    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      outLines.push('');
      continue;
    }

    // GFM table separator rows (| :--- | ---: |) -> omit separator line
    if (/^\|?[\s:]*-{2,}[\s:|]*\|?$/.test(trimmed)) {
      continue;
    }

    let line = rawLine;

    // Strip blockquote markers (> )
    line = line.replace(/^\s*(?:>\s?)+/, '');

    // Strip ATX headings (# .. ######)
    line = line.replace(/^\s{0,3}#{1,6}\s+/, '').replace(/\s+#+\s*$/, '');

    // Task checkboxes & list bullets: keep readable text cleanly
    line = line
      .replace(/^\s*[-*+]\s+\[[xX ]\]\s+/, '')
      .replace(/^\s*[-*+]\s+/, '')
      .replace(/^\s*\d+[.)]\s+/, '');

    // GFM table rows -> space/tab separated cells
    if (/^\s*\|.*\|\s*$/.test(line)) {
      line = line
        .replace(/^\s*\|/, '')
        .replace(/\|\s*$/, '')
        .split('|')
        .map((cell) => cell.trim())
        .join('  |  ');
    }

    // Images ![alt](url) -> alt, Links [text](url) -> text, autolinks <url> -> url
    line = line
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
      .replace(/<(https?:\/\/[^>]+)>/gi, '$1');

    // Inline code `code` -> code
    line = line.replace(/`+([^`]+)`+/g, '$1');

    // Bold, italic, strikethrough markers
    line = line
      .replace(/(\*\*\*|___)(.*?)\1/g, '$2')
      .replace(/(\*\*|__)(.*?)\1/g, '$2')
      .replace(/(\*|_)(.*?)\1/g, '$2')
      .replace(/~~(.*?)~~/g, '$1');

    // Unescape common backslash-escaped punctuation
    line = line.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1');

    outLines.push(line.replace(/[ \t]+$/g, ''));
  }

  return outLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function getEstimatedFirestoreDocBytes(
  name: string,
  content: string
): number {
  const encoder = new TextEncoder();
  const contentBytes = encoder.encode(content).length;
  const nameBytes = encoder.encode(name).length;
  // Add ~512 bytes for Firestore document metadata, keys, timestamps, and IDs
  return contentBytes + nameBytes + 512;
}

export function canSaveMarkdownToFirestore(
  name: string,
  content: string
): { ok: true } | { ok: false; reason: string } {
  const trimmedName = name.trim();
  const trimmedContent = content.trim();
  if (!trimmedName) {
    return {
      ok: false,
      reason: 'Enter a document name before saving to Firestore.',
    };
  }
  if (!trimmedContent) {
    return {
      ok: false,
      reason: 'Document content cannot be empty.',
    };
  }
  if (
    trimmedContent.length > SCHEMA_LIMITS.MARKDOWN_DOC_CONTENT_MAX ||
    getEstimatedFirestoreDocBytes(trimmedName, trimmedContent) >
      SCHEMA_LIMITS.FIRESTORE_DOC_MAX_BYTES
  ) {
    return {
      ok: false,
      reason:
        "This file is larger than Firestore's 1 MB document limit, so it cannot be saved to your account. You can still read, view, and copy all of it here without saving.",
    };
  }
  return { ok: true };
}
