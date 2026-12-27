import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
import {
  addSessionTokens,
  createCvSession,
  deleteCvSession,
  getCvSession,
  RETENTION_MINUTES,
  updateCvSession,
} from './server/sessionStore.ts';
import { extractPdfText, PdfExtractionError } from './server/pdfExtractor.ts';
import {
  buildChatSystemInstruction,
  buildChatUserPrompt,
  buildReviewSystemInstruction,
  buildReviewUserPrompt,
  detectInjectionSignals,
} from './server/promptGuard.ts';
import {
  AiServiceError,
  generateStructuredReview,
  getProviderStatus,
  streamChatReply,
} from './server/aiProviders.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 2403;
const IS_PROD = process.env.NODE_ENV === 'production';
const MAX_PDF_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const FREE_TIER_SESSION_TOKEN_BUDGET = 120_000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 1,
    fileSize: MAX_PDF_SIZE_BYTES,
  },
});

const app = express();
app.use(express.json({ limit: '1mb' }));

// Public status endpoint (never exposes any secret values).
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    providers: getProviderStatus(),
    retentionMinutes: RETENTION_MINUTES,
    sessionTokenBudget: FREE_TIER_SESSION_TOKEN_BUDGET,
  });
});

// Step 1: Upload PDF CV, validate & extract text, create short-lived in-memory session.
app.post('/api/cv/extract', upload.single('cv'), async (req: Request, res: Response) => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please select a PDF file to upload.' });
      return;
    }

    const ext = path.extname(file.originalname || '').toLowerCase();
    const isPdfMime = file.mimetype === 'application/pdf';
    if (ext !== '.pdf' && !isPdfMime) {
      res.status(400).json({
        error: `"${file.originalname}" is not a PDF. Please upload a .pdf version of your CV.`,
      });
      return;
    }

    const extracted = await extractPdfText(file.buffer, file.originalname || 'cv.pdf');
    const injectionWarnings = detectInjectionSignals(extracted.text);

    const session = createCvSession({
      fileName: file.originalname || 'cv.pdf',
      fileSize: file.size,
      pageCount: extracted.pageCount,
      cvText: extracted.text,
      injectionWarnings,
    });

    res.json({
      sessionId: session.id,
      fileName: session.fileName,
      fileSize: session.fileSize,
      pageCount: session.pageCount,
      charCount: extracted.charCount,
      wordCount: extracted.wordCount,
      preview: extracted.preview,
      retentionMinutes: RETENTION_MINUTES,
      expiresAt: session.expiresAt,
      untrustedNoticeDetected: injectionWarnings.length > 0,
    });
  } catch (err) {
    if (err instanceof PdfExtractionError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Unable to read that PDF right now. Please try again.' });
  }
});

// Step 2: Generate the first structured CV review (verdict, top 3 strengths, top 3 fixes, 2–3 rewritten bullets).
app.post('/api/review', async (req: Request, res: Response) => {
  try {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    const jobDescription =
      typeof req.body?.jobDescription === 'string'
        ? req.body.jobDescription.trim().slice(0, 12_000)
        : '';

    if (!sessionId) {
      res.status(400).json({ error: 'Missing CV session. Please upload your PDF first.' });
      return;
    }

    const session = getCvSession(sessionId);
    if (!session) {
      res.status(404).json({
        error: `Your CV session expired (after ${RETENTION_MINUTES} minutes) or was deleted. Please re-upload your PDF to continue.`,
      });
      return;
    }

    const hasInjectionSignal =
      session.injectionWarnings.length > 0 || detectInjectionSignals(jobDescription).length > 0;

    const systemInstruction = buildReviewSystemInstruction(
      Boolean(jobDescription),
      hasInjectionSignal
    );
    const userPrompt = buildReviewUserPrompt(session.cvText, jobDescription);

    const result = await generateStructuredReview(systemInstruction, userPrompt);

    const tokensUsed = addSessionTokens(
      session.id,
      result.estimatedInputTokens + result.estimatedOutputTokens
    );

    updateCvSession(session.id, {
      jobDescription,
      reviewSummaryJson: JSON.stringify(result.review),
    });

    res.json({
      review: result.review,
      provider: result.provider,
      tokensUsed,
      turnTokens: result.estimatedInputTokens + result.estimatedOutputTokens,
      sessionTokenBudget: FREE_TIER_SESSION_TOKEN_BUDGET,
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    if (err instanceof AiServiceError) {
      res.status(err.status).json({ error: err.message, retryable: err.retryable });
      return;
    }
    res.status(502).json({
      error: 'The review service encountered an unexpected error. Please retry.',
      retryable: true,
    });
  }
});

// Step 3: Stream follow-up chat replies while keeping CV, job description, and initial review in context.
app.post('/api/chat', async (req: Request, res: Response) => {
  try {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    const message =
      typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 4_000) : '';
    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];

    if (!sessionId) {
      res.status(400).json({ error: 'Missing CV session. Please upload your PDF first.' });
      return;
    }
    if (!message) {
      res.status(400).json({ error: 'Please type a question before sending.' });
      return;
    }

    const session = getCvSession(sessionId);
    if (!session) {
      res.status(404).json({
        error: `Your CV session expired (after ${RETENTION_MINUTES} minutes) or was deleted. Please upload your PDF again to keep chatting.`,
      });
      return;
    }

    const history = rawHistory
      .filter(
        (m: unknown): m is { role: 'user' | 'assistant'; content: string } =>
          Boolean(m) &&
          typeof m === 'object' &&
          ((m as { role?: unknown }).role === 'user' || (m as { role?: unknown }).role === 'assistant') &&
          typeof (m as { content?: unknown }).content === 'string' &&
          (m as { content: string }).content.trim().length > 0
      )
      .slice(-14);

    const hasInjectionSignal =
      session.injectionWarnings.length > 0 || detectInjectionSignals(session.jobDescription).length > 0;

    const systemInstruction = buildChatSystemInstruction(
      Boolean(session.jobDescription),
      hasInjectionSignal
    );
    const userPrompt = buildChatUserPrompt({
      cvText: session.cvText,
      jobDescription: session.jobDescription,
      reviewSummaryJson: session.reviewSummaryJson,
      history,
      userMessage: message,
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    const abortController = new AbortController();
    // Use res.on('close') — in Node 18+, req.on('close') fires as soon as the POST body
    // finishes being read, which would prematurely abort the stream before any token arrives.
    const onClientClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.on('close', onClientClose);

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 10_000);

    try {
      const streamResult = await streamChatReply(systemInstruction, userPrompt, {
        signal: abortController.signal,
        onDelta: (chunk) => {
          if (!res.writableEnded) {
            res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
          }
        },
      });

      const tokensUsed = addSessionTokens(
        session.id,
        streamResult.estimatedInputTokens + streamResult.estimatedOutputTokens
      );

      if (!res.writableEnded) {
        res.write(
          `data: ${JSON.stringify({
            done: true,
            provider: streamResult.provider,
            tokensUsed,
            turnTokens: streamResult.estimatedInputTokens + streamResult.estimatedOutputTokens,
            sessionTokenBudget: FREE_TIER_SESSION_TOKEN_BUDGET,
          })}\n\n`
        );
        res.end();
      }
    } finally {
      clearInterval(keepAlive);
      res.off('close', onClientClose);
    }
  } catch (err) {
    const errorMsg =
      err instanceof AiServiceError
        ? err.message
        : 'Unable to generate a reply right now. Please retry.';
    const retryable = err instanceof AiServiceError ? err.retryable : true;
    const status = err instanceof AiServiceError ? err.status : 502;

    if (!res.headersSent) {
      res.status(status).json({ error: errorMsg, retryable });
    } else if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify({ error: errorMsg, retryable })}\n\n`);
      res.end();
    }
  }
});

// Explicit deletion when user clicks "Start Over" or closes chat.
app.delete('/api/session/:id', (req: Request, res: Response) => {
  const deleted = deleteCvSession(String(req.params.id || ''));
  res.json({ deleted });
});

// Beacon-friendly deletion endpoint (navigator.sendBeacon sends POST on pagehide/tab close).
app.post('/api/session/:id/delete', (req: Request, res: Response) => {
  const deleted = deleteCvSession(String(req.params.id || ''));
  res.json({ deleted });
});

// Handle multer upload errors cleanly.
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const e = err as { code?: string; message?: string };
  if (e?.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({
      error: 'That PDF is larger than 10 MB. Please compress it or export a smaller PDF.',
    });
    return;
  }
  res.status(400).json({ error: e?.message || 'Invalid request.' });
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CV Reviewer server listening on http://localhost:${PORT}`);
  });
}

export { app };

const invokedDirectly =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
