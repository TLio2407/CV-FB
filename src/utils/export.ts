import type { ChatMessage, ExtractedCv, StructuredCvReview } from '../types';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildMarkdownReport(params: {
  cv: ExtractedCv;
  review: StructuredCvReview;
  messages: ChatMessage[];
  jobDescription: string;
}): string {
  const { cv, review, messages, jobDescription } = params;
  const lines: string[] = [
    `# CV Review — ${cv.fileName}`,
    '',
    `- **Verdict:** ${review.verdict.label}`,
    `- **Pages:** ${cv.pageCount}`,
    `- **Words extracted:** ${cv.wordCount.toLocaleString()}`,
    jobDescription.trim() ? `- **Tailored to job description:** Yes` : `- **Tailored to job description:** No`,
    '',
    '## Overall Verdict',
    review.verdict.summary,
    '',
  ];

  if (review.roleAlignmentNote) {
    lines.push('## Role Alignment');
    lines.push(review.roleAlignmentNote);
    lines.push('');
  }

  lines.push('## Top 3 Strengths');
  review.strengths.forEach((s, i) => {
    lines.push(`${i + 1}. **${s.title}** — ${s.detail}`);
  });
  lines.push('');

  lines.push('## Top 3 Fixes');
  review.fixes.forEach((f, i) => {
    lines.push(`${i + 1}. **[${f.priority}] ${f.title}** — ${f.detail}`);
    lines.push(`   - *Action:* ${f.action}`);
  });
  lines.push('');

  lines.push('## Rewritten Bullet Points');
  review.rewrittenBullets.forEach((b, i) => {
    lines.push(`### Bullet ${i + 1}`);
    lines.push(`- **Before:** ${b.before}`);
    lines.push(`- **After:** ${b.after}`);
    lines.push(`- **Why:** ${b.why}`);
    lines.push('');
  });

  const conversation = messages.filter((m) => !m.error && m.content.trim());
  if (conversation.length > 0) {
    lines.push('## Follow-up Chat');
    lines.push('');
    conversation.forEach((m) => {
      lines.push(`**${m.role === 'user' ? 'You' : 'Reviewer'}:**`);
      lines.push(m.content);
      lines.push('');
    });
  }

  return lines.join('\n');
}

export function downloadMarkdown(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
