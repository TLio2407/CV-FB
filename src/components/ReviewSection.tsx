import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  OctagonAlert,
  Printer,
  ShieldAlert,
} from 'lucide-react';
import type {
  ChatMessage,
  ExtractedCv,
  FixPriority,
  StructuredCvReview,
  VerdictLabel,
} from '../types';
import { buildMarkdownReport, downloadMarkdown, formatBytes } from '../utils/export';

interface ReviewSectionProps {
  cv: ExtractedCv;
  review: StructuredCvReview;
  messages: ChatMessage[];
  jobDescription: string;
  provider: string;
  tokensUsed: number;
  sessionTokenBudget: number;
}

function verdictStyle(label: VerdictLabel): { bg: string; border: string; text: string; icon: 'good' | 'warn' | 'bad' } {
  switch (label) {
    case 'Strong Fit':
      return { bg: 'bg-[#F0FDF4]', border: 'border-[#BBF7D0]', text: 'text-[#14532D]', icon: 'good' };
    case 'Good Foundation':
      return { bg: 'bg-[#EFF6FF]', border: 'border-[#BFDBFE]', text: 'text-[#1E3A8A]', icon: 'good' };
    case 'Needs Work':
      return { bg: 'bg-[#FFFBEB]', border: 'border-[#FDE68A]', text: 'text-[#78350F]', icon: 'warn' };
    case 'Critical Gaps':
      return { bg: 'bg-[#FEF2F2]', border: 'border-[#FECACA]', text: 'text-[#7F1D1D]', icon: 'bad' };
  }
}

function priorityStyle(priority: FixPriority): string {
  switch (priority) {
    case 'High':
      return 'text-[#B91C1C]';
    case 'Medium':
      return 'text-[#92400E]';
    case 'Low':
      return 'text-[#1E40AF]';
  }
}

export function ReviewSection({
  cv,
  review,
  messages,
  jobDescription,
  provider,
  tokensUsed,
  sessionTokenBudget,
}: ReviewSectionProps) {
  const [copiedBulletIdx, setCopiedBulletIdx] = useState<number | null>(null);
  const [exportNote, setExportNote] = useState<string | null>(null);

  const vStyle = verdictStyle(review.verdict.label);
  const usagePercent = Math.min(100, Math.round((tokensUsed / Math.max(1, sessionTokenBudget)) * 100));

  const handleCopyBullet = async (idx: number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBulletIdx(idx);
      window.setTimeout(() => setCopiedBulletIdx((cur) => (cur === idx ? null : cur)), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  const handleExportMarkdown = () => {
    const md = buildMarkdownReport({ cv, review, messages, jobDescription });
    const baseName = cv.fileName.replace(/\.pdf$/i, '') || 'cv-review';
    downloadMarkdown(`${baseName}-review.md`, md);
    setExportNote('Markdown downloaded');
    window.setTimeout(() => setExportNote(null), 2000);
  };

  const handleExportPdf = () => {
    window.print();
  };

  return (
    <div className="h-full overflow-y-auto bg-white print-full">
      <div className="mx-auto max-w-2xl px-4 py-5 sm:px-6 sm:py-6 space-y-6 pb-8">
        {/* File Summary & Export Controls */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E2E8F0] pb-4">
          <div className="min-w-0">
            <h1 className="font-display text-lg sm:text-xl font-semibold text-[#0F172A] truncate">
              {cv.fileName}
            </h1>
            <p className="mt-0.5 text-xs text-[#475569] tabular-nums">
              {formatBytes(cv.fileSize)}
              <span className="mx-1.5" aria-hidden="true">·</span>
              {cv.pageCount} {cv.pageCount === 1 ? 'page' : 'pages'}
              <span className="mx-1.5" aria-hidden="true">·</span>
              {cv.wordCount.toLocaleString()} words
              {provider && (
                <>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span className="capitalize">{provider}</span>
                </>
              )}
            </p>
          </div>

          <div className="flex items-center gap-2 no-print shrink-0">
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span>{exportNote ?? 'Markdown'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5 shrink-0" />
              <span>PDF</span>
            </button>
          </div>
        </div>

        {/* Untrusted Input Guardrail Notice (only when injection phrase detected) */}
        {cv.untrustedNoticeDetected && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-3 text-xs leading-relaxed text-[#78350F]">
            <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0 text-[#B45309]" />
            <p>
              <strong>Heads up:</strong> Your CV contained text resembling AI instructions. It was safely treated as plain document text and ignored.
            </p>
          </div>
        )}

        {/* Overall Verdict Card */}
        <section
          aria-labelledby="verdict-heading"
          className={`rounded-2xl border p-4 sm:p-5 ${vStyle.bg} ${vStyle.border}`}
        >
          <div className={`flex items-center gap-2 text-sm font-semibold ${vStyle.text}`}>
            {vStyle.icon === 'good' && <CheckCircle2 className="h-4 w-4 shrink-0" />}
            {vStyle.icon === 'warn' && <AlertTriangle className="h-4 w-4 shrink-0" />}
            {vStyle.icon === 'bad' && <OctagonAlert className="h-4 w-4 shrink-0" />}
            <h2 id="verdict-heading" className="font-display">
              Overall Verdict: {review.verdict.label}
            </h2>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-[#0F172A]">
            {review.verdict.summary}
          </p>
          {review.roleAlignmentNote && (
            <p className="mt-2.5 pt-2.5 border-t border-black/10 text-xs leading-relaxed text-[#1E293B]">
              <strong>Role alignment:</strong> {review.roleAlignmentNote}
            </p>
          )}
        </section>

        {/* Top 3 Strengths */}
        <section aria-labelledby="strengths-heading">
          <h2 id="strengths-heading" className="font-display text-base font-semibold text-[#0F172A] mb-3">
            Top 3 Strengths
          </h2>
          <ol className="space-y-2.5" role="list">
            {review.strengths.map((s, idx) => (
              <li
                key={idx}
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 sm:p-4"
              >
                <p className="text-sm font-semibold text-[#0F172A]">
                  <span className="text-[#15803D] mr-2 tabular-nums">{idx + 1}.</span>
                  {s.title}
                </p>
                <p className="mt-1 text-sm leading-relaxed text-[#334155]">{s.detail}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* Top 3 Fixes */}
        <section aria-labelledby="fixes-heading">
          <h2 id="fixes-heading" className="font-display text-base font-semibold text-[#0F172A] mb-3">
            Top 3 Fixes
          </h2>
          <ol className="space-y-2.5" role="list">
            {review.fixes.map((f, idx) => (
              <li
                key={idx}
                className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 sm:p-4 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-[#0F172A]">
                    <span className="text-[#475569] mr-2 tabular-nums">{idx + 1}.</span>
                    {f.title}
                  </p>
                  <span className={`text-xs font-semibold ${priorityStyle(f.priority)}`}>
                    {f.priority} priority
                  </span>
                </div>
                <p className="text-sm leading-relaxed text-[#334155]">{f.detail}</p>
                <p className="text-xs leading-relaxed text-[#0F172A] bg-[#F1F5F9] rounded-lg px-3 py-2">
                  <strong>Next step:</strong> {f.action}
                </p>
              </li>
            ))}
          </ol>
        </section>

        {/* Rewritten Bullet Points with Per-Bullet Copy Button */}
        <section aria-labelledby="bullets-heading">
          <h2 id="bullets-heading" className="font-display text-base font-semibold text-[#0F172A] mb-3">
            Rewritten Bullet Points
          </h2>
          <div className="space-y-3">
            {review.rewrittenBullets.map((b, idx) => {
              const copied = copiedBulletIdx === idx;
              return (
                <article
                  key={idx}
                  className="rounded-xl border border-[#CBD5E1] bg-white overflow-hidden"
                >
                  <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#334155] tabular-nums">
                      Bullet {idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyBullet(idx, b.after)}
                      className="min-h-[44px] -my-2 -mr-2 inline-flex items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] transition-colors cursor-pointer no-print"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#15803D]" />
                          <span className="text-[#15803D]">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy rewrite</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="p-4 space-y-3 text-sm leading-relaxed">
                    <div>
                      <p className="text-xs font-medium text-[#475569] mb-1">Before</p>
                      <p className="text-[#334155]">{b.before}</p>
                    </div>
                    <div className="rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] p-3">
                      <p className="text-xs font-medium text-[#1E3A8A] mb-1">After</p>
                      <p className="font-medium text-[#0F172A]">{b.after}</p>
                    </div>
                    <p className="text-xs text-[#475569]">
                      <strong className="text-[#0F172A]">Why it works:</strong> {b.why}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* Token Usage Meter (Stretch Goal) */}
        <section
          aria-label="Session token usage"
          className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 no-print"
        >
          <div className="flex items-center justify-between gap-3 text-xs text-[#334155] tabular-nums">
            <span>Estimated session token usage</span>
            <span className="font-medium text-[#0F172A]">
              {tokensUsed.toLocaleString()} / {sessionTokenBudget.toLocaleString()} ({usagePercent}%)
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#CBD5E1]">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                usagePercent > 80 ? 'bg-[#B45309]' : 'bg-[#1D4ED8]'
              }`}
              style={{ width: `${usagePercent}%` }}
            />
          </div>
        </section>
      </div>
    </div>
  );
}
