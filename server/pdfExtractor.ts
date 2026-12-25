import { extractText, getDocumentProxy } from 'unpdf';

export interface ExtractedPdfResult {
  text: string;
  pageCount: number;
  charCount: number;
  wordCount: number;
  preview: string;
}

export class PdfExtractionError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'PdfExtractionError';
    this.status = status;
  }
}

const MAX_CV_CHARS = 40_000;
const MIN_READABLE_CHARS = 40;

/**
 * Checks the PDF magic bytes (%PDF-) so renamed non-PDF files fail cleanly.
 */
function hasPdfSignature(buffer: Buffer): boolean {
  if (buffer.length < 5) return false;
  const header = buffer.subarray(0, 1024).toString('latin1');
  return header.includes('%PDF-');
}

export async function extractPdfText(buffer: Buffer, fileName = 'cv.pdf'): Promise<ExtractedPdfResult> {
  if (!buffer || buffer.length === 0) {
    throw new PdfExtractionError(`"${fileName}" is empty. Please upload a valid PDF CV.`);
  }

  if (!hasPdfSignature(buffer)) {
    throw new PdfExtractionError(
      `"${fileName}" is not a valid PDF file. Please export your CV as a PDF (.pdf) and try again.`
    );
  }

  try {
    const uint8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const pdf = await getDocumentProxy(uint8);
    const { totalPages, text } = await extractText(pdf, { mergePages: true });

    const normalized = String(text ?? '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (normalized.length < MIN_READABLE_CHARS) {
      throw new PdfExtractionError(
        `"${fileName}" appears to be a scanned image or contains almost no selectable text. Please upload a text-based PDF (for example, exported directly from Word, Google Docs, or LaTeX).`,
        422
      );
    }

    const bounded = normalized.slice(0, MAX_CV_CHARS);
    const words = bounded.split(/\s+/).filter(Boolean);

    return {
      text: bounded,
      pageCount: totalPages || 1,
      charCount: bounded.length,
      wordCount: words.length,
      preview: bounded.slice(0, 320),
    };
  } catch (err) {
    if (err instanceof PdfExtractionError) {
      throw err;
    }

    const message = err instanceof Error ? err.message : String(err);
    if (/password|encrypt/i.test(message)) {
      throw new PdfExtractionError(
        `"${fileName}" is password-protected or encrypted. Please remove the password and upload an unlocked PDF.`,
        422
      );
    }

    throw new PdfExtractionError(
      `We could not read "${fileName}". The PDF may be corrupted or use an unsupported format. Try re-exporting it as a standard PDF.`,
      422
    );
  }
}
