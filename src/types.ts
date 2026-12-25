export type UploadStage = 'idle' | 'reading' | 'extracting' | 'reviewing';

export interface ExtractedCv {
  sessionId: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  charCount: number;
  wordCount: number;
  preview: string;
  retentionMinutes: number;
  expiresAt: number;
  untrustedNoticeDetected: boolean;
}

export type VerdictLabel =
  | 'Strong Fit'
  | 'Good Foundation'
  | 'Needs Work'
  | 'Critical Gaps';

export type FixPriority = 'High' | 'Medium' | 'Low';

export interface StructuredCvReview {
  verdict: {
    label: VerdictLabel;
    summary: string;
  };
  strengths: Array<{
    title: string;
    detail: string;
  }>;
  fixes: Array<{
    priority: FixPriority;
    title: string;
    detail: string;
    action: string;
  }>;
  rewrittenBullets: Array<{
    before: string;
    after: string;
    why: string;
  }>;
  roleAlignmentNote?: string;
  suggestedQuestions: string[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  error?: boolean;
  retryPrompt?: string;
  provider?: string;
}

export const MAX_PDF_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const DEFAULT_SESSION_TOKEN_BUDGET = 120_000;
