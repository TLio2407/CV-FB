import { useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { UploadStage } from '../types';
import { formatBytes } from '../utils/export';

interface UploadScreenProps {
  selectedFile: File | null;
  jobDescription: string;
  stage: UploadStage;
  progressPercent: number;
  error: string | null;
  retentionMinutes: number;
  onSelectFile: (file: File) => void;
  onClearFile: () => void;
  onJobDescriptionChange: (value: string) => void;
  onStartReview: () => void;
  onClearError: () => void;
}

const STAGE_LABEL: Record<UploadStage, string> = {
  idle: '',
  reading: 'Reading PDF file…',
  extracting: 'Extracting text from PDF…',
  reviewing: 'Generating structured CV review…',
};

export function UploadScreen({
  selectedFile,
  jobDescription,
  stage,
  progressPercent,
  error,
  retentionMinutes,
  onSelectFile,
  onClearFile,
  onJobDescriptionChange,
  onStartReview,
  onClearError,
}: UploadScreenProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showJd, setShowJd] = useState(Boolean(jobDescription.trim()));
  const dragDepth = useRef(0);

  const isBusy = stage !== 'idle';

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current -= 1;
    if (dragDepth.current <= 0) {
      dragDepth.current = 0;
      setIsDragging(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = 0;
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onSelectFile(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onSelectFile(file);
    e.target.value = '';
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
      {/* Headline */}
      <div className="mb-6">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#0F172A] [text-wrap:balance]">
          Get a crisp, actionable review of your PDF CV
        </h1>
        <p className="mt-2 text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Upload your CV to receive an overall verdict, your top three strengths, top three fixes, and rewritten bullet points — then ask follow-up questions in chat.
        </p>
      </div>

      {/* Error Alert */}
      {error && (
        <div
          role="alert"
          className="mb-5 flex items-start justify-between gap-3 rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-sm text-[#7F1D1D]"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-[#B91C1C]" />
            <p className="leading-relaxed break-words">{error}</p>
          </div>
          <button
            type="button"
            onClick={onClearError}
            aria-label="Dismiss error"
            className="min-h-[44px] min-w-[44px] -my-2 -mr-2 flex items-center justify-center rounded-lg text-[#7F1D1D] hover:bg-[#FEE2E2] transition-colors shrink-0 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Hidden File Picker Fallback */}
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Choose a PDF CV file"
      />

      {/* Primary Upload Surface */}
      <div className="rounded-2xl border border-[#CBD5E1] bg-white p-4 sm:p-6 space-y-5">
        <div
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`rounded-xl border border-dashed px-4 py-8 sm:px-6 sm:py-10 text-center transition-colors ${
            isDragging
              ? 'border-[#1D4ED8] bg-[#EFF6FF]'
              : 'border-[#94A3B8] bg-[#F8FAFC] hover:border-[#475569]'
          }`}
        >
          <div
            className={`mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl transition-colors ${
              isDragging ? 'bg-[#1D4ED8] text-white' : 'bg-[#EFF6FF] text-[#1D4ED8]'
            }`}
          >
            <Upload className="h-5 w-5" />
          </div>

          <p className="font-display text-base font-semibold text-[#0F172A]">
            {isDragging ? 'Drop your PDF CV here' : 'Drag and drop your PDF CV'}
          </p>
          <p className="mt-1 text-sm text-[#475569]">
            Text-based PDF files up to 10 MB
          </p>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => inputRef.current?.click()}
            className="mt-5 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1E293B] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <span>Choose PDF File</span>
          </button>
        </div>

        {/* Selected File Card */}
        {selectedFile && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
            <div className="flex items-center gap-3 min-w-0">
              <FileText className="h-5 w-5 text-[#1D4ED8] shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#0F172A] truncate">
                  {selectedFile.name}
                </p>
                <p className="text-xs text-[#475569] tabular-nums">
                  {formatBytes(selectedFile.size)}
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span>PDF</span>
                </p>
              </div>
            </div>

            {!isBusy && (
              <button
                type="button"
                onClick={onClearFile}
                aria-label={`Remove ${selectedFile.name}`}
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-lg text-[#475569] hover:bg-[#FEE2E2] hover:text-[#B91C1C] transition-colors shrink-0 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}

        {/* Progress Bar while Reading / Extracting / Reviewing */}
        {isBusy && (
          <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3.5" aria-live="polite">
            <div className="flex items-center justify-between gap-3 text-sm font-medium text-[#1E3A8A]">
              <span className="inline-flex items-center gap-2 min-w-0">
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                <span className="truncate">{STAGE_LABEL[stage]}</span>
              </span>
              <span className="text-xs tabular-nums shrink-0">{progressPercent}%</span>
            </div>
            <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#DBEAFE]">
              <div
                className="h-full rounded-full bg-[#1D4ED8] transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}

        {/* Optional Job Description (Stretch Goal) */}
        <div className="border-t border-[#E2E8F0] pt-4">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => setShowJd((v) => !v)}
            className="min-h-[44px] w-full flex items-center justify-between gap-2 text-left text-sm font-medium text-[#0F172A] hover:text-[#1D4ED8] transition-colors cursor-pointer"
          >
            <span>
              Tailor feedback to a job description{' '}
              <span className="font-normal text-[#475569]">(optional)</span>
            </span>
            {showJd ? (
              <ChevronUp className="h-4 w-4 text-[#475569] shrink-0" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[#475569] shrink-0" />
            )}
          </button>

          {showJd && (
            <div className="mt-2">
              <label htmlFor="job-description-input" className="sr-only">
                Paste target job description
              </label>
              <textarea
                id="job-description-input"
                value={jobDescription}
                onChange={(e) => onJobDescriptionChange(e.target.value)}
                disabled={isBusy}
                rows={4}
                placeholder="Paste the job posting here so the verdict, fixes, and rewritten bullets target that role..."
                className="w-full resize-y rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#475569] focus:border-[#1D4ED8] focus:bg-white transition-colors"
              />
            </div>
          )}
        </div>

        {/* Primary Action */}
        <button
          type="button"
          disabled={!selectedFile || isBusy}
          onClick={onStartReview}
          className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-5 py-3 text-sm font-semibold text-white hover:bg-[#1E40AF] active:scale-[0.99] disabled:bg-[#94A3B8] disabled:text-white disabled:cursor-not-allowed transition-all cursor-pointer"
        >
          {isBusy ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              <span>Working on your review…</span>
            </>
          ) : (
            <>
              <span>Review My CV</span>
              <ArrowRight className="h-4 w-4 shrink-0" />
            </>
          )}
        </button>

        {/* Clear Retention Notice */}
        <div className="flex items-start gap-2.5 rounded-xl bg-[#F1F5F9] px-3.5 py-3 text-xs leading-relaxed text-[#334155]">
          <ShieldCheck className="h-4 w-4 mt-0.5 shrink-0 text-[#0F172A]" />
          <p>
            <strong>Privacy &amp; retention:</strong> Your CV text is kept in temporary server memory for up to{' '}
            <strong className="tabular-nums">{retentionMinutes} minutes</strong> so follow-up questions stay in context. It is never saved to disk or browser storage, and it is deleted immediately when you click <strong>Start Over</strong> or close this tab.
          </p>
        </div>
      </div>
    </div>
  );
}
