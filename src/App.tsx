import { useCallback, useEffect, useRef, useState } from 'react';
import { ClipboardCheck, MessageSquare, RotateCcw } from 'lucide-react';
import {
  DEFAULT_SESSION_TOKEN_BUDGET,
  MAX_PDF_SIZE_BYTES,
} from './types';
import type {
  ChatMessage,
  ExtractedCv,
  StructuredCvReview,
  UploadStage,
} from './types';
import { UploadScreen } from './components/UploadScreen';
import { ReviewSection } from './components/ReviewSection';
import { ChatPanel } from './components/ChatPanel';

type MobileView = 'review' | 'chat';

export default function App() {
  const [retentionMinutes, setRetentionMinutes] = useState(30);
  const [sessionTokenBudget, setSessionTokenBudget] = useState(DEFAULT_SESSION_TOKEN_BUDGET);

  // Upload & review lifecycle state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [jobDescription, setJobDescription] = useState('');
  const [stage, setStage] = useState<UploadStage>('idle');
  const [progressPercent, setProgressPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Active CV session state (kept strictly in React memory — never localStorage)
  const [cv, setCv] = useState<ExtractedCv | null>(null);
  const [review, setReview] = useState<StructuredCvReview | null>(null);
  const [provider, setProvider] = useState('');
  const [tokensUsed, setTokensUsed] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [mobileView, setMobileView] = useState<MobileView>('review');

  const abortRef = useRef<AbortController | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeSessionIdRef.current = cv?.sessionId ?? null;
  }, [cv?.sessionId]);

  // Load server retention & budget defaults on mount (never exposes API keys).
  useEffect(() => {
    fetch('/api/health')
      .then((res) => res.json())
      .then((data: { retentionMinutes?: number; sessionTokenBudget?: number }) => {
        if (typeof data.retentionMinutes === 'number') setRetentionMinutes(data.retentionMinutes);
        if (typeof data.sessionTokenBudget === 'number') {
          setSessionTokenBudget(data.sessionTokenBudget);
        }
      })
      .catch(() => {
        // Defaults remain active if health endpoint is unreachable.
      });
  }, []);

  // Delete CV from server memory immediately when closing the tab or navigating away.
  useEffect(() => {
    const deleteOnExit = () => {
      const id = activeSessionIdRef.current;
      if (id && navigator.sendBeacon) {
        navigator.sendBeacon(`/api/session/${encodeURIComponent(id)}/delete`);
      }
    };
    window.addEventListener('pagehide', deleteOnExit);
    return () => {
      window.removeEventListener('pagehide', deleteOnExit);
    };
  }, []);

  // Prevent browser from navigating away if user drops a PDF outside the drop box.
  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault();
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  const stopStreaming = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsStreaming(false);
  }, []);

  const handleSelectFile = useCallback((file: File) => {
    setError(null);
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setError(`"${file.name}" is not a PDF file. Please choose a .pdf CV.`);
      return;
    }
    if (file.size === 0) {
      setError(`"${file.name}" is empty. Please choose a valid PDF.`);
      return;
    }
    if (file.size > MAX_PDF_SIZE_BYTES) {
      setError(`"${file.name}" exceeds the 10 MB limit. Please upload a smaller PDF.`);
      return;
    }
    setSelectedFile(file);
  }, []);

  const handleStartReview = useCallback(async () => {
    if (!selectedFile || stage !== 'idle') return;
    setError(null);
    setStage('reading');
    setProgressPercent(20);

    let createdSessionId: string | null = null;

    try {
      // Step 1: Upload PDF & extract text on server
      const formData = new FormData();
      formData.append('cv', selectedFile);

      setStage('extracting');
      setProgressPercent(45);

      const extractRes = await fetch('/api/cv/extract', {
        method: 'POST',
        body: formData,
      });

      const extractData = await extractRes.json().catch(() => ({}));
      if (!extractRes.ok) {
        throw new Error(extractData?.error || 'Could not extract text from this PDF.');
      }

      const extracted = extractData as ExtractedCv;
      createdSessionId = extracted.sessionId;
      setProgressPercent(68);

      // Step 2: Generate structured first review
      setStage('reviewing');
      const reviewRes = await fetch('/api/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: extracted.sessionId,
          jobDescription: jobDescription.trim(),
        }),
      });

      const reviewData = await reviewRes.json().catch(() => ({}));
      if (!reviewRes.ok) {
        throw new Error(reviewData?.error || 'Could not generate your CV review. Please retry.');
      }

      setProgressPercent(100);
      setCv(extracted);
      setReview(reviewData.review as StructuredCvReview);
      setProvider(String(reviewData.provider || ''));
      setTokensUsed(Number(reviewData.tokensUsed || 0));
      if (typeof reviewData.sessionTokenBudget === 'number') {
        setSessionTokenBudget(reviewData.sessionTokenBudget);
      }
      setMessages([]);
      setMobileView('review');
    } catch (err) {
      // Clean up partially created server session if review generation failed.
      if (createdSessionId) {
        fetch(`/api/session/${encodeURIComponent(createdSessionId)}`, { method: 'DELETE' }).catch(
          () => {}
        );
      }
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setStage('idle');
      setProgressPercent(0);
    }
  }, [jobDescription, selectedFile, stage]);

  const handleStartOver = useCallback(() => {
    stopStreaming();
    const id = cv?.sessionId;
    if (id) {
      fetch(`/api/session/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    }
    setCv(null);
    setReview(null);
    setSelectedFile(null);
    setJobDescription('');
    setMessages([]);
    setTokensUsed(0);
    setProvider('');
    setError(null);
    setMobileView('review');
  }, [cv?.sessionId, stopStreaming]);

  const runChatRequest = useCallback(
    async (promptText: string, historyForServer: Array<{ role: 'user' | 'assistant'; content: string }>, assistantMsgId: string) => {
      if (!cv) return;
      setIsStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            sessionId: cv.sessionId,
            message: promptText,
            history: historyForServer,
          }),
        });

        if (!response.ok) {
          const payload = await response.json().catch(() => ({}));
          throw new Error(payload?.error || `Request failed (${response.status}).`);
        }
        if (!response.body) {
          throw new Error('Streaming is unavailable right now. Please retry.');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let accumulated = '';
        let receivedDone = false;

        const processEventBlock = (rawEvent: string) => {
          const dataLines = rawEvent
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim());
          if (dataLines.length === 0) return;

          const jsonStr = dataLines.join('\n').trim();
          if (!jsonStr || jsonStr === '[DONE]') return;

          const data = JSON.parse(jsonStr) as {
            text?: string;
            done?: boolean;
            error?: string;
            provider?: string;
            tokensUsed?: number;
          };

          if (data.error) {
            throw new Error(data.error);
          }
          if (data.text) {
            accumulated += data.text;
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantMsgId ? { ...m, content: accumulated } : m))
            );
          }
          if (data.done) {
            receivedDone = true;
            if (typeof data.tokensUsed === 'number') setTokensUsed(data.tokensUsed);
            if (data.provider) {
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantMsgId ? { ...m, provider: data.provider } : m))
              );
            }
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

          const events = buffer.split('\n\n');
          buffer = events.pop() ?? '';

          for (const rawEvent of events) {
            processEventBlock(rawEvent);
          }
        }

        // Flush any remaining partial SSE block when the stream closes cleanly.
        const remaining = (buffer + decoder.decode()).replace(/\r\n/g, '\n').trim();
        if (remaining) {
          processEventBlock(remaining);
        }

        if (!accumulated.trim()) {
          throw new Error(
            receivedDone
              ? 'The reviewer returned an empty reply. Please retry.'
              : 'The connection ended before a reply arrived. Please retry.'
          );
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId && !m.content
                ? { ...m, content: 'Reply stopped.' }
                : m
            )
          );
        } else {
          const msg =
            err instanceof Error
              ? err.message
              : 'Temporary error while replying. Please retry.';
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, content: msg, error: true, retryPrompt: promptText }
                : m
            )
          );
        }
      } finally {
        abortRef.current = null;
        setIsStreaming(false);
      }
    },
    [cv]
  );

  const handleSendMessage = useCallback(
    (text: string) => {
      if (!cv || isStreaming) return;
      const now = Date.now();
      const userMsg: ChatMessage = { id: `u-${now}`, role: 'user', content: text };
      const assistantId = `a-${now + 1}`;
      const assistantMsg: ChatMessage = { id: assistantId, role: 'assistant', content: '' };

      const historyForServer = messages
        .filter((m) => !m.error && m.content.trim())
        .map((m) => ({ role: m.role, content: m.content }));

      setMessages((prev) => [...prev, userMsg, assistantMsg]);
      void runChatRequest(text, historyForServer, assistantId);
    },
    [cv, isStreaming, messages, runChatRequest]
  );

  const handleRetryMessage = useCallback(
    (errorMsgId: string, promptText: string) => {
      if (!cv || isStreaming) return;
      const historyForServer = messages
        .filter((m) => m.id !== errorMsgId && !m.error && m.content.trim())
        .map((m) => ({ role: m.role, content: m.content }));

      // Remove the failed assistant message and replace with a fresh pending one, preserving the conversation.
      setMessages((prev) =>
        prev.map((m) =>
          m.id === errorMsgId
            ? { ...m, content: '', error: false, retryPrompt: undefined }
            : m
        )
      );
      void runChatRequest(promptText, historyForServer, errorMsgId);
    },
    [cv, isStreaming, messages, runChatRequest]
  );

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#F7F8FA] text-[#0F172A]">
      {/* Compact Sticky Header */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#E2E8F0] bg-white px-3 sm:px-5 pt-safe no-print">
        <span className="font-display text-lg font-semibold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0">
          LensReview
        </span>

        {cv && (
          <p className="hidden md:block text-xs text-[#475569] truncate">
            Kept in memory for {cv.retentionMinutes} min · Deleted when you start over or close tab
          </p>
        )}

        {cv && (
          <button
            type="button"
            onClick={handleStartOver}
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            <span>Start Over</span>
          </button>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 min-h-0 overflow-hidden">
        {!cv || !review ? (
          <div className="h-full overflow-y-auto overflow-x-hidden">
            <UploadScreen
              selectedFile={selectedFile}
              jobDescription={jobDescription}
              stage={stage}
              progressPercent={progressPercent}
              error={error}
              retentionMinutes={retentionMinutes}
              onSelectFile={handleSelectFile}
              onClearFile={() => {
                setSelectedFile(null);
                setError(null);
              }}
              onJobDescriptionChange={setJobDescription}
              onStartReview={handleStartReview}
              onClearError={() => setError(null)}
            />
          </div>
        ) : (
          <div className="flex h-full min-h-0 flex-col">
            {/* Mobile Retention Strip + Segmented View Switcher (< lg) */}
            <div className="shrink-0 border-b border-[#E2E8F0] bg-white px-3 py-2 lg:hidden no-print">
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F1F5F9] p-1">
                <button
                  type="button"
                  onClick={() => setMobileView('review')}
                  className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                    mobileView === 'review'
                      ? 'bg-white text-[#0F172A] shadow-sm'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  <ClipboardCheck className="h-4 w-4 shrink-0" />
                  <span>Review</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileView('chat')}
                  className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                    mobileView === 'chat'
                      ? 'bg-white text-[#0F172A] shadow-sm'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  <MessageSquare className="h-4 w-4 shrink-0" />
                  <span>
                    Chat{messages.length > 0 ? ` (${messages.length})` : ''}
                  </span>
                </button>
              </div>
              <p className="mt-1.5 text-center text-[11px] text-[#475569]">
                CV kept in memory {cv.retentionMinutes} min · Deleted on Start Over or tab close
              </p>
            </div>

            {/* Active Panels: Tabbed on Mobile (360px+), Side-by-Side on Desktop (lg+) */}
            <div className="flex flex-1 min-h-0 overflow-hidden">
              <section
                aria-label="CV Review"
                className={`${
                  mobileView === 'review' ? 'block' : 'hidden'
                } lg:block w-full lg:w-[54%] xl:w-[56%] h-full min-w-0 lg:border-r lg:border-[#E2E8F0] overflow-hidden print-full`}
              >
                <ReviewSection
                  cv={cv}
                  review={review}
                  messages={messages}
                  jobDescription={jobDescription}
                  provider={provider}
                  tokensUsed={tokensUsed}
                  sessionTokenBudget={sessionTokenBudget}
                />
              </section>

              <section
                aria-label="Follow-up Chat"
                className={`${
                  mobileView === 'chat' ? 'flex' : 'hidden'
                } lg:flex flex-col w-full lg:w-[46%] xl:w-[44%] h-full min-w-0 overflow-hidden no-print`}
              >
                <ChatPanel
                  messages={messages}
                  suggestedQuestions={review.suggestedQuestions}
                  isStreaming={isStreaming}
                  onSendMessage={handleSendMessage}
                  onRetryMessage={handleRetryMessage}
                  onStopStreaming={stopStreaming}
                />
              </section>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
