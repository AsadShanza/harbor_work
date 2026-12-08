import { useRef, useState } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  BookOpen,
  BookmarkPlus,
  Code2,
  Copy,
  FileText,
  FolderOpen,
  Loader2,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  canSaveMarkdownToFirestore,
  formatMarkdownFileSize,
  getEstimatedFirestoreDocBytes,
  readMarkdownFile,
  stripMarkdownFormatting,
} from '../lib/markdownReader';
import { SCHEMA_LIMITS, type MarkdownDocument } from '../types';

const TEXT_SIZE_STEPS = [
  { px: 14, label: '14px', classes: 'text-[14px] leading-[1.7]' },
  { px: 15, label: '15px', classes: 'text-[15px] leading-[1.72]' },
  { px: 16, label: '16px', classes: 'text-[16px] leading-[1.75]' },
  { px: 18, label: '18px', classes: 'text-[18px] leading-[1.75]' },
  { px: 20, label: '20px', classes: 'text-[20px] leading-[1.72]' },
  { px: 22, label: '22px', classes: 'text-[22px] leading-[1.68]' },
] as const;

const SAMPLE_MARKDOWN_PLACEHOLDER = `# Markdown Reader

Upload a \`.md\`, \`.markdown\`, or \`.txt\` file above—or switch to **Raw** view to paste Markdown text.

- Supports headings, lists, **bold**, *italic*, links, blockquotes, tables, and code blocks.
- Adjust text size anytime using **A-** and **A+** for comfortable mobile reading.`;

export function MarkdownReaderSection({
  markdownDocs = [],
  onCreateMarkdownDoc,
  onUpdateMarkdownDoc,
  onDeleteMarkdownDoc,
  onCopyMarkdownDoc,
  onCopySuccess,
  onPlayTone,
}: {
  markdownDocs?: MarkdownDocument[];
  onCreateMarkdownDoc?: (data: {
    name: string;
    content: string;
  }) => Promise<void>;
  onUpdateMarkdownDoc?: (
    docId: string,
    data: { name?: string; content?: string }
  ) => Promise<void>;
  onDeleteMarkdownDoc?: (docId: string) => Promise<void>;
  onCopyMarkdownDoc?: (item: MarkdownDocument) => Promise<void>;
  onCopySuccess: (msg: string) => void;
  onPlayTone?: () => void;
}) {
  const [markdownContent, setMarkdownContent] = useState('');
  const [loadedFileMeta, setLoadedFileMeta] = useState<{
    fileName: string;
    fileSize: number;
  } | null>(null);
  const [viewMode, setViewMode] = useState<'document' | 'raw'>('document');
  const [sizeStepIdx, setSizeStepIdx] = useState(2); // Default 16px
  const [readingFile, setReadingFile] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);

  // Save to Firestore state
  const [saveDocName, setSaveDocName] = useState('');
  const [savingDoc, setSavingDoc] = useState(false);

  // Saved list inline rename/delete state
  const [renamingDocId, setRenamingDocId] = useState<string | null>(null);
  const [renameDocValue, setRenameDocValue] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(
    null
  );
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const readerSurfaceRef = useRef<HTMLDivElement | null>(null);

  const activeStep = TEXT_SIZE_STEPS[sizeStepIdx] || TEXT_SIZE_STEPS[2];
  const hasContent = markdownContent.trim().length > 0;
  const estimatedSaveBytes = hasContent
    ? getEstimatedFirestoreDocBytes(saveDocName || 'doc', markdownContent)
    : 0;
  const exceedsFirestoreLimit =
    hasContent &&
    (markdownContent.trim().length > SCHEMA_LIMITS.MARKDOWN_DOC_CONTENT_MAX ||
      estimatedSaveBytes > SCHEMA_LIMITS.FIRESTORE_DOC_MAX_BYTES);

  const copyToClipboard = async (text: string, toastText: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const el = document.createElement('textarea');
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    onPlayTone?.();
    onCopySuccess(toastText);
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setReaderError(null);
    setReadingFile(true);
    try {
      const loaded = await readMarkdownFile(file);
      setMarkdownContent(loaded.content);
      setLoadedFileMeta({
        fileName: loaded.fileName,
        fileSize: loaded.fileSize,
      });
      setViewMode('document');

      const baseName = loaded.fileName
        .replace(/\.(md|markdown|txt)$/i, '')
        .trim();
      if (baseName) {
        setSaveDocName(baseName.slice(0, SCHEMA_LIMITS.MARKDOWN_DOC_NAME_MAX));
      }

      onPlayTone?.();
      onCopySuccess(`Loaded ${loaded.fileName}`);
    } catch (err) {
      setReaderError(
        err instanceof Error
          ? err.message
          : 'Could not read the selected file.'
      );
    } finally {
      setReadingFile(false);
    }
  };

  const handleRemoveFile = () => {
    setMarkdownContent('');
    setLoadedFileMeta(null);
    setReaderError(null);
    setSaveDocName('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    onCopySuccess('File removed');
  };

  const handleSaveDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateMarkdownDoc) return;

    const check = canSaveMarkdownToFirestore(saveDocName, markdownContent);
    if (!check.ok) {
      setReaderError(check.reason);
      return;
    }

    setReaderError(null);
    setSavingDoc(true);
    try {
      await onCreateMarkdownDoc({
        name: saveDocName.trim(),
        content: markdownContent,
      });
      setSaveDocName('');
      onCopySuccess(`Saved: ${saveDocName.trim()}`);
    } catch (err) {
      setReaderError(
        err instanceof Error
          ? err.message
          : 'Failed to save Markdown document.'
      );
    } finally {
      setSavingDoc(false);
    }
  };

  const handleOpenSavedDoc = (docItem: MarkdownDocument) => {
    setMarkdownContent(docItem.content);
    setLoadedFileMeta({
      fileName: docItem.name,
      fileSize: new TextEncoder().encode(docItem.content).length,
    });
    setSaveDocName(docItem.name);
    setViewMode('document');
    setReaderError(null);
    onPlayTone?.();
    onCopySuccess(`Opened ${docItem.name}`);
    readerSurfaceRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
    });
  };

  const handleSaveRename = async (e: React.FormEvent, docId: string) => {
    e.preventDefault();
    if (!onUpdateMarkdownDoc) return;
    const trimmed = renameDocValue.trim();
    if (!trimmed) {
      setReaderError('Document name cannot be empty.');
      return;
    }

    setReaderError(null);
    setSavingRename(true);
    try {
      await onUpdateMarkdownDoc(docId, { name: trimmed });
      setRenamingDocId(null);
      onCopySuccess(`Renamed to ${trimmed}`);
    } catch (err) {
      setReaderError(
        err instanceof Error ? err.message : 'Failed to rename document.'
      );
    } finally {
      setSavingRename(false);
    }
  };

  const handleConfirmDelete = async (docId: string) => {
    if (!onDeleteMarkdownDoc) return;
    setReaderError(null);
    setDeletingDocId(docId);
    try {
      await onDeleteMarkdownDoc(docId);
      setConfirmDeleteDocId(null);
      if (renamingDocId === docId) setRenamingDocId(null);
      onCopySuccess('Document deleted');
    } catch (err) {
      setReaderError(
        err instanceof Error ? err.message : 'Failed to delete document.'
      );
    } finally {
      setDeletingDocId(null);
    }
  };

  return (
    <article
      ref={readerSurfaceRef}
      aria-label="Markdown Reader"
      className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-4"
    >
      {/* Header + Upload Button */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h2 className="font-display text-sm font-bold text-[#FFBC7C] flex items-center gap-2">
            <BookOpen className="w-4 h-4 shrink-0" />
            <span>Markdown Reader</span>
          </h2>
          <p className="text-[11px] text-[#8C90A1]">
            Read .md, .markdown, or .txt files locally on your device (up to 10
            MB)
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          onChange={(e) => void handleFilePick(e)}
          className="hidden"
        />

        <button
          type="button"
          disabled={readingFile}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-[#0066FF] hover:bg-[#0054D6] active:scale-[0.99] text-xs font-semibold text-[#F8F7FF] transition-all disabled:opacity-60"
        >
          {readingFile ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Upload className="w-4 h-4" />
          )}
          <span>{readingFile ? 'Reading...' : 'Upload .md file'}</span>
        </button>
      </div>

      {/* Clear Error Alert */}
      {readerError && (
        <div
          role="alert"
          className="rounded-lg bg-[#93000A]/25 border border-[#FFB4AB]/50 px-3 py-2.5 flex items-start gap-2 text-xs text-[#FFB4AB]"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="flex-1">{readerError}</span>
          <button
            type="button"
            onClick={() => setReaderError(null)}
            aria-label="Dismiss error"
            className="p-0.5 rounded hover:bg-[#93000A]/40"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Loaded File Info & Remove Button */}
      {loadedFileMeta && (
        <div className="rounded-lg bg-[#141A32] border border-[#424656] px-3 py-2.5 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-4 h-4 text-[#B3C5FF] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#DCE1FF] truncate">
                {loadedFileMeta.fileName}
              </p>
              <p className="text-[11px] text-[#8C90A1] tabular-nums">
                {formatMarkdownFileSize(loadedFileMeta.fileSize)}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRemoveFile}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#FFB4AB] text-xs font-semibold text-[#FFB4AB] transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Remove file</span>
          </button>
        </div>
      )}

      {/* View Toggle (Document / Raw) & Text Size Controls (A- / A+) */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div
          role="group"
          aria-label="Markdown view mode"
          className="inline-flex p-1 rounded-lg bg-[#060D24] border border-[#424656] gap-1"
        >
          <button
            type="button"
            onClick={() => setViewMode('document')}
            className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              viewMode === 'document'
                ? 'bg-[#0066FF] text-[#F8F7FF]'
                : 'text-[#C2C6D8] hover:text-[#DCE1FF]'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Document</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('raw')}
            className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              viewMode === 'raw'
                ? 'bg-[#0066FF] text-[#F8F7FF]'
                : 'text-[#C2C6D8] hover:text-[#DCE1FF]'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Raw</span>
          </button>
        </div>

        <div
          role="group"
          aria-label="Reading text size"
          className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#060D24] border border-[#424656]"
        >
          <button
            type="button"
            disabled={sizeStepIdx === 0}
            onClick={() => setSizeStepIdx((idx) => Math.max(0, idx - 1))}
            aria-label="Decrease text size"
            className="min-w-[40px] min-h-[38px] px-2.5 rounded-md text-xs font-bold text-[#DCE1FF] hover:bg-[#141A32] disabled:opacity-40 transition-colors"
          >
            A-
          </button>
          <span className="px-2 text-[11px] font-mono-studio text-[#C2C6D8] tabular-nums">
            {activeStep.label}
          </span>
          <button
            type="button"
            disabled={sizeStepIdx === TEXT_SIZE_STEPS.length - 1}
            onClick={() =>
              setSizeStepIdx((idx) =>
                Math.min(TEXT_SIZE_STEPS.length - 1, idx + 1)
              )
            }
            aria-label="Increase text size"
            className="min-w-[40px] min-h-[38px] px-2.5 rounded-md text-xs font-bold text-[#DCE1FF] hover:bg-[#141A32] disabled:opacity-40 transition-colors"
          >
            A+
          </button>
        </div>
      </div>

      {/* Document / Raw Surface (Explicitly select-text enabled) */}
      {viewMode === 'document' ? (
        <div
          className={`rounded-xl bg-[#0D142C] border border-[#424656] p-4 sm:p-6 select-text break-words ${activeStep.classes}`}
        >
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            skipHtml={true}
            urlTransform={(url) => defaultUrlTransform(url)}
            components={{
              h1: ({ children }) => (
                <h1 className="font-display font-bold text-[1.5em] leading-[1.25] text-[#F8F7FF] mt-5 mb-3 first:mt-0 pb-2 border-b border-[#424656]/70">
                  {children}
                </h1>
              ),
              h2: ({ children }) => (
                <h2 className="font-display font-bold text-[1.3em] leading-[1.3] text-[#F8F7FF] mt-5 mb-2.5 first:mt-0">
                  {children}
                </h2>
              ),
              h3: ({ children }) => (
                <h3 className="font-display font-semibold text-[1.15em] leading-[1.35] text-[#DCE1FF] mt-4 mb-2 first:mt-0">
                  {children}
                </h3>
              ),
              h4: ({ children }) => (
                <h4 className="font-display font-semibold text-[1.05em] leading-[1.4] text-[#DCE1FF] mt-3.5 mb-1.5">
                  {children}
                </h4>
              ),
              h5: ({ children }) => (
                <h5 className="font-display font-semibold text-[0.98em] leading-[1.4] text-[#C2C6D8] mt-3 mb-1.5">
                  {children}
                </h5>
              ),
              h6: ({ children }) => (
                <h6 className="font-display font-semibold text-[0.92em] leading-[1.4] text-[#8C90A1] mt-3 mb-1.5">
                  {children}
                </h6>
              ),
              p: ({ children }) => (
                <p className="my-3 first:mt-0 last:mb-0 text-[#DCE1FF] select-text">
                  {children}
                </p>
              ),
              strong: ({ children }) => (
                <strong className="font-semibold text-[#F8F7FF]">
                  {children}
                </strong>
              ),
              em: ({ children }) => (
                <em className="italic text-[#DCE1FF]">{children}</em>
              ),
              del: ({ children }) => (
                <del className="line-through text-[#8C90A1]">{children}</del>
              ),
              a: ({ href, children }) => (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#B3C5FF] underline decoration-[#B3C5FF]/50 underline-offset-2 hover:text-[#F8F7FF] break-words"
                >
                  {children}
                </a>
              ),
              ul: ({ children }) => (
                <ul className="my-3 pl-5 list-disc space-y-1.5 text-[#DCE1FF]">
                  {children}
                </ul>
              ),
              ol: ({ children }) => (
                <ol className="my-3 pl-5 list-decimal space-y-1.5 text-[#DCE1FF]">
                  {children}
                </ol>
              ),
              li: ({ children }) => (
                <li className="marker:text-[#FFBC7C] select-text">
                  {children}
                </li>
              ),
              blockquote: ({ children }) => (
                <blockquote className="my-4 rounded-lg border border-[#424656] bg-[#141A32]/75 px-4 py-3 text-[#C2C6D8] italic select-text">
                  {children}
                </blockquote>
              ),
              hr: () => <hr className="my-5 border-t border-[#424656]/80" />,
              table: ({ children }) => (
                <div className="my-4 w-full overflow-x-auto rounded-lg border border-[#424656]">
                  <table className="w-full border-collapse text-left text-[0.9em]">
                    {children}
                  </table>
                </div>
              ),
              thead: ({ children }) => (
                <thead className="bg-[#141A32] border-b border-[#424656] text-[#FFBC7C]">
                  {children}
                </thead>
              ),
              tbody: ({ children }) => <tbody>{children}</tbody>,
              tr: ({ children }) => (
                <tr className="border-b last:border-b-0 border-[#424656]/50">
                  {children}
                </tr>
              ),
              th: ({ children }) => (
                <th className="px-3 py-2 font-semibold whitespace-nowrap border-r last:border-r-0 border-[#424656]/60">
                  {children}
                </th>
              ),
              td: ({ children }) => (
                <td className="px-3 py-2 text-[#DCE1FF] align-top border-r last:border-r-0 border-[#424656]/40">
                  {children}
                </td>
              ),
              pre: ({ children }) => (
                <pre className="my-4 w-full overflow-x-auto rounded-lg bg-[#060D24] border border-[#424656] p-3.5 font-mono-studio text-[0.85em] leading-[1.6] text-[#DCE1FF] select-text">
                  {children}
                </pre>
              ),
              code: ({ children }) => (
                <code className="font-mono-studio text-[#FFBC7C] bg-[#141A32] px-1.5 py-0.5 rounded text-[0.88em] [pre_&]:bg-transparent [pre_&]:p-0 [pre_&]:text-[#DCE1FF] [pre_&]:text-[1em] [pre_&]:rounded-none select-text">
                  {children}
                </code>
              ),
            }}
          >
            {hasContent ? markdownContent : SAMPLE_MARKDOWN_PLACEHOLDER}
          </ReactMarkdown>
        </div>
      ) : (
        <textarea
          rows={12}
          aria-label="Raw markdown content"
          value={markdownContent}
          onChange={(e) => setMarkdownContent(e.target.value)}
          placeholder="Paste or upload raw Markdown here..."
          className={`w-full rounded-xl bg-[#060D24] border border-[#424656] p-4 font-mono-studio text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none select-text ${activeStep.classes}`}
        />
      )}

      {/* Copy Text & Copy Plain Text Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          disabled={!hasContent}
          onClick={() => void copyToClipboard(markdownContent, 'Copied')}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#141A32] border border-[#424656] hover:border-[#B3C5FF] active:scale-[0.99] text-xs font-semibold text-[#DCE1FF] transition-all disabled:opacity-50"
        >
          <Copy className="w-4 h-4 text-[#B3C5FF]" />
          <span>Copy text</span>
        </button>

        <button
          type="button"
          disabled={!hasContent}
          onClick={() =>
            void copyToClipboard(
              stripMarkdownFormatting(markdownContent),
              'Copied'
            )
          }
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#141A32] border border-[#424656] hover:border-[#FFBC7C] active:scale-[0.99] text-xs font-semibold text-[#DCE1FF] transition-all disabled:opacity-50"
        >
          <Copy className="w-4 h-4 text-[#FFBC7C]" />
          <span>Copy plain text</span>
        </button>
      </div>

      {/* Friendly Firestore 1 MB Limit Notice (when oversized) */}
      {exceedsFirestoreLimit && (
        <p className="text-[11px] leading-relaxed text-[#FFBC7C] bg-[#141A32]/80 border border-[#FFBC7C]/40 rounded-lg px-3 py-2">
          This document exceeds Firestore&apos;s 1 MB document limit, so it
          cannot be saved to your account. You can still read and copy all of it
          right here.
        </p>
      )}

      {/* Save Document Form */}
      <form
        onSubmit={(e) => void handleSaveDocument(e)}
        className="rounded-lg bg-[#141A32]/80 border border-[#424656]/80 p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
      >
        <input
          type="text"
          maxLength={SCHEMA_LIMITS.MARKDOWN_DOC_NAME_MAX}
          aria-label="Custom name for Markdown document"
          value={saveDocName}
          onChange={(e) => setSaveDocName(e.target.value)}
          placeholder="Document name to save (e.g. Research Notes)"
          className="flex-1 min-h-[44px] rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-xs text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
        />
        <button
          type="submit"
          disabled={savingDoc || !saveDocName.trim() || !hasContent}
          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-[#222941] border border-[#424656] hover:border-[#FFBC7C] text-xs font-semibold text-[#FFBC7C] transition-colors disabled:opacity-50 shrink-0"
        >
          <BookmarkPlus className="w-4 h-4" />
          <span>{savingDoc ? 'Saving...' : 'Save document'}</span>
        </button>
      </form>

      {/* Saved Markdown Documents List */}
      {markdownDocs.length > 0 && (
        <div className="flex flex-col gap-2.5 pt-2 border-t border-[#424656]/70">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#DCE1FF]">
              Saved Markdown Documents ({markdownDocs.length})
            </span>
            <span className="text-[11px] text-[#8C90A1]">
              Private to your account
            </span>
          </div>

          <div className="flex flex-col gap-2">
            {markdownDocs.map((docItem) => {
              const isRenaming = renamingDocId === docItem.id;
              const isConfirmingDelete = confirmDeleteDocId === docItem.id;

              return (
                <div
                  key={docItem.id}
                  className="rounded-lg bg-[#141A32] border border-[#424656] p-3 flex flex-col gap-2"
                >
                  {isRenaming ? (
                    <form
                      onSubmit={(e) => void handleSaveRename(e, docItem.id)}
                      className="flex items-center gap-2 flex-wrap"
                    >
                      <input
                        type="text"
                        required
                        maxLength={SCHEMA_LIMITS.MARKDOWN_DOC_NAME_MAX}
                        value={renameDocValue}
                        onChange={(e) => setRenameDocValue(e.target.value)}
                        aria-label="Rename saved document"
                        className="flex-1 min-w-[180px] min-h-[38px] rounded-lg bg-[#060D24] border border-[#B3C5FF] px-2.5 py-1.5 text-xs text-[#DCE1FF] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={savingRename || !renameDocValue.trim()}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold disabled:opacity-50"
                      >
                        {savingRename ? '...' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingDocId(null)}
                        className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[#424656] text-xs text-[#C2C6D8]"
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <div className="min-w-0">
                      <h3 className="text-xs font-semibold text-[#DCE1FF] truncate">
                        {docItem.name}
                      </h3>
                      <p className="text-[11px] text-[#8C90A1] tabular-nums">
                        {formatMarkdownFileSize(
                          new TextEncoder().encode(docItem.content).length
                        )}{' '}
                        · Copies: {docItem.copyCount}
                      </p>
                    </div>
                  )}

                  <p className="font-mono-studio text-[12px] leading-5 text-[#C2C6D8] bg-[#060D24]/70 rounded-md px-2.5 py-2 line-clamp-2 whitespace-pre-wrap break-words">
                    {docItem.content}
                  </p>

                  <div className="flex items-center flex-wrap gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleOpenSavedDoc(docItem)}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0066FF] hover:bg-[#0054D6] text-xs font-semibold text-[#F8F7FF] transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Open</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (onCopyMarkdownDoc) {
                          void onCopyMarkdownDoc(docItem);
                          onCopySuccess('Copied');
                        } else {
                          void copyToClipboard(docItem.content, 'Copied');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#B3C5FF] text-xs font-semibold text-[#DCE1FF] transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5 text-[#B3C5FF]" />
                      <span>Copy</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setRenamingDocId(docItem.id);
                        setRenameDocValue(docItem.name);
                        setConfirmDeleteDocId(null);
                      }}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#FFBC7C] text-xs font-semibold text-[#DCE1FF] transition-colors"
                    >
                      <Tag className="w-3.5 h-3.5 text-[#FFBC7C]" />
                      <span>Rename</span>
                    </button>

                    {isConfirmingDelete ? (
                      <div className="inline-flex items-center gap-1.5 ml-auto">
                        <button
                          type="button"
                          disabled={deletingDocId === docItem.id}
                          onClick={() => void handleConfirmDelete(docItem.id)}
                          className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#93000A] text-[#FFB4AB] text-xs font-semibold hover:bg-[#B3000E] disabled:opacity-50"
                        >
                          {deletingDocId === docItem.id
                            ? 'Deleting...'
                            : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteDocId(null)}
                          className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[#424656] text-xs text-[#C2C6D8]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteDocId(docItem.id);
                          setRenamingDocId(null);
                        }}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#FFB4AB] text-xs font-semibold text-[#FFB4AB] transition-colors ml-auto"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </article>
  );
}
