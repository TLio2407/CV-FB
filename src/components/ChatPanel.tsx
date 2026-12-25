import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  AlertCircle,
  ArrowDown,
  Check,
  Copy,
  MessageSquare,
  RotateCcw,
  Send,
  Square,
} from 'lucide-react';
import type { ChatMessage } from '../types';
import { MarkdownContent } from './MarkdownContent';

interface ChatPanelProps {
  messages: ChatMessage[];
  suggestedQuestions: string[];
  isStreaming: boolean;
  onSendMessage: (text: string) => void;
  onRetryMessage: (errorMsgId: string, promptText: string) => void;
  onStopStreaming: () => void;
}

export function ChatPanel({
  messages,
  suggestedQuestions,
  isStreaming,
  onSendMessage,
  onRetryMessage,
  onStopStreaming,
}: ChatPanelProps) {
  const [input, setInput] = useState('');
  const [isAutoScrollPaused, setIsAutoScrollPaused] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const userScrolledUpRef = useRef(false);

  const scrollToBottom = (smooth = true) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
    userScrolledUpRef.current = false;
    setIsAutoScrollPaused(false);
  };

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const scrolledUp = distanceFromBottom > 80;
    userScrolledUpRef.current = scrolledUp;
    setIsAutoScrollPaused(scrolledUp);
  };

  // Auto-scroll on new streamed tokens only when the user hasn't scrolled up to read earlier messages.
  useEffect(() => {
    if (!userScrolledUpRef.current) {
      const el = scrollContainerRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [messages, isStreaming]);

  const handleSubmit = () => {
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    userScrolledUpRef.current = false;
    setIsAutoScrollPaused(false);
    setShowSuggestions(false);
    onSendMessage(trimmed);
    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleChipClick = (question: string) => {
    if (isStreaming) return;
    userScrolledUpRef.current = false;
    setIsAutoScrollPaused(false);
    setShowSuggestions(false);
    onSendMessage(question);
  };

  const handleCopyReply = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      // Clipboard may be restricted in some environments
    }
  };

  const showInlineChips = suggestedQuestions.length > 0 && (messages.length < 3 || showSuggestions);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#F8FAFC]">
      {/* Scrollable Conversation Thread */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="relative flex-1 min-h-0 overflow-y-auto px-3 py-4 sm:px-4 sm:py-5 space-y-4"
      >
        {messages.length === 0 ? (
          <div className="mx-auto max-w-md py-6 text-center">
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              Ask follow-up questions
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#334155]">
              Your CV stays in context for this chat. Ask to rewrite another bullet, prep for interview questions, or check role fit.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            const isLast = messages[messages.length - 1]?.id === msg.id;
            const isTyping = !isUser && !msg.error && !msg.content && isStreaming && isLast;
            const isActivelyStreaming = !isUser && !msg.error && Boolean(msg.content) && isStreaming && isLast;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] sm:max-w-[88%] rounded-2xl px-4 py-3 break-words ${
                    isUser
                      ? 'bg-[#0F172A] text-white'
                      : msg.error
                      ? 'border border-[#FCA5A5] bg-[#FEF2F2] text-[#7F1D1D]'
                      : 'border border-[#E2E8F0] bg-white text-[#0F172A]'
                  }`}
                >
                  {isUser ? (
                    <p className="text-sm leading-relaxed whitespace-pre-wrap">
                      {msg.content}
                    </p>
                  ) : msg.error ? (
                    <div className="space-y-2.5 text-sm">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-[#B91C1C]" />
                        <p className="leading-relaxed">{msg.content}</p>
                      </div>
                      {msg.retryPrompt && (
                        <button
                          type="button"
                          disabled={isStreaming}
                          onClick={() => onRetryMessage(msg.id, msg.retryPrompt as string)}
                          className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#B91C1C] bg-white px-3.5 py-2 text-xs font-semibold text-[#7F1D1D] hover:bg-[#FEE2E2] disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Retry</span>
                        </button>
                      )}
                    </div>
                  ) : isTyping ? (
                    <div
                      className="flex items-center gap-2 py-0.5 text-xs text-[#475569]"
                      aria-label="Thinking"
                      aria-live="polite"
                    >
                      <span className="inline-flex items-center gap-1">
                        <span className="typing-dot h-2 w-2 rounded-full bg-[#475569]" />
                        <span className="typing-dot h-2 w-2 rounded-full bg-[#475569]" />
                        <span className="typing-dot h-2 w-2 rounded-full bg-[#475569]" />
                      </span>
                      <span>Thinking…</span>
                    </div>
                  ) : (
                    <MarkdownContent content={msg.content} />
                  )}
                </div>

                {/* Assistant footer actions: Copy + Provider label + streaming status */}
                {!isUser && !msg.error && msg.content && (
                  <div className="mt-1 ml-1 flex items-center gap-2 text-[11px] text-[#475569]">
                    <button
                      type="button"
                      onClick={() => handleCopyReply(msg.id, msg.content)}
                      className="min-h-[32px] inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[#E2E8F0]/70 hover:text-[#0F172A] transition-colors cursor-pointer"
                    >
                      {copiedId === msg.id ? (
                        <>
                          <Check className="h-3 w-3 text-[#15803D]" />
                          <span className="text-[#15803D] font-medium">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>

                    {isActivelyStreaming ? (
                      <span aria-live="polite">Writing reply…</span>
                    ) : (
                      msg.provider && <span className="capitalize">via {msg.provider}</span>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Clickable Suggested Follow-Up Chips */}
        {showInlineChips && (
          <div className="pt-2">
            <p className="text-xs font-medium text-[#475569] mb-2">
              Suggested questions
            </p>
            <div className="flex flex-wrap gap-2">
              {suggestedQuestions.map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  disabled={isStreaming}
                  onClick={() => handleChipClick(q)}
                  className="min-h-[44px] rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-left text-xs font-medium text-[#0F172A] hover:border-[#1D4ED8] hover:bg-[#EFF6FF] hover:text-[#1E3A8A] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Jump to Latest Button when Auto-Scroll is Paused */}
      {isAutoScrollPaused && (
        <div className="relative flex justify-center -mt-12 mb-2 pointer-events-none z-10">
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="pointer-events-auto min-h-[40px] inline-flex items-center gap-1.5 rounded-full border border-[#CBD5E1] bg-white px-3.5 py-1.5 text-xs font-medium text-[#0F172A] shadow-md hover:bg-[#F8FAFC] transition-colors cursor-pointer"
          >
            <ArrowDown className="h-3.5 w-3.5" />
            <span>Jump to latest</span>
          </button>
        </div>
      )}

      {/* Pinned Bottom Composer */}
      <div className="shrink-0 border-t border-[#E2E8F0] bg-white p-2.5 sm:p-3 pb-safe">
        <div className="flex items-end gap-2 rounded-xl border border-[#94A3B8] bg-[#F8FAFC] p-1.5 focus-within:border-[#1D4ED8] focus-within:bg-white transition-colors">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 128)}px`;
            }}
            onKeyDown={handleKeyDown}
            rows={1}
            placeholder="Ask a follow-up question..."
            aria-label="Follow-up message"
            className="flex-1 min-w-0 max-h-[128px] min-h-[44px] resize-none bg-transparent py-2.5 px-2 text-sm text-[#0F172A] placeholder:text-[#475569] focus:outline-none leading-snug"
          />

          {isStreaming ? (
            <button
              type="button"
              onClick={onStopStreaming}
              aria-label="Stop generating reply"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#B91C1C] px-3 text-xs font-semibold text-white hover:bg-[#991B1B] transition-colors shrink-0 cursor-pointer"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span className="hidden sm:inline">Stop</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!input.trim()}
              onClick={handleSubmit}
              aria-label="Send message"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:bg-[#94A3B8] disabled:cursor-not-allowed transition-colors shrink-0 cursor-pointer"
            >
              <Send className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 px-1">
          <p className="text-[11px] text-[#475569] hidden sm:block">
            Enter to send · Shift+Enter for new line
          </p>

          {suggestedQuestions.length > 0 && messages.length >= 3 && (
            <button
              type="button"
              onClick={() => setShowSuggestions((v) => !v)}
              className="min-h-[32px] inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] transition-colors cursor-pointer ml-auto"
            >
              <MessageSquare className="h-3 w-3" />
              <span>{showSuggestions ? 'Hide prompts' : 'Quick prompts'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
