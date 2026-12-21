import { useEffect, useMemo, useRef, useState } from 'react';
import assistantLogo from '../assets/assistant-logo.svg';
import {
  clearAllWidgetState,
  clearPageGoalResume,
  dispatchPageActions,
  getAgentErrorMessage,
  readChatState,
  readPageGoalResume,
  requestPageSnapshot,
  requestSiteContext,
  savePageGoalResume,
  saveChatState,
  sendAgentMessage,
} from '../services/agentApi.js';
import {
  buildCacheContext,
  getMode,
  getSiteContext,
  saveContactFacts,
  saveDocumentIndex,
  saveSiteContext,
  setMode,
} from '../services/widgetCache.js';
import MessageBubble from './MessageBubble.jsx';
import StatusIndicator from './StatusIndicator.jsx';
import { useCyclingStatus } from '../hooks/useCyclingStatus.js';
import { selectLoadingSequence } from '../utils/loadingStatus.js';

const UI_TEXT = {
  title: 'Bank Assistant',
  online: 'Online',
  welcome: 'Hello! How can I help you today?',
  placeholder: 'Write your message...',
  fallback: 'I reviewed your request.',
  send: 'Send message',
  close: 'Close widget',
  refresh: 'New conversation',
  openLauncher: 'Open Bank Assistant',
  closeLauncher: 'Close Bank Assistant',
};

function createId(prefix) {
  if (window.crypto?.randomUUID) {
    return `${prefix}-${window.crypto.randomUUID()}`;
  }

  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function createMessage(role, content, extra = {}) {
  return {
    id: createId(role),
    role,
    content,
    timestamp: new Date().toISOString(),
    ...extra,
  };
}

function buildConversationHistory(messages) {
  return messages
    .filter((message) => message.content && ['user', 'bot'].includes(message.role))
    .map((message) => ({
      role: message.role === 'user' ? 'user' : 'assistant',
      content: message.content,
    }));
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="m7.4 6 10.6 10.6-1.4 1.4L6 7.4 7.4 6Zm10.6 1.4L7.4 18 6 16.6 16.6 6 18 7.4Z" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z" />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 12.8h12.1l-4.8 4.8 1.3 1.4L20 11.6 12.6 4.2l-1.3 1.4 4.8 4.8H4v2.4Z" />
    </svg>
  );
}

function ChatWidget() {
  // Restore any conversation stashed before the host page navigated (widget reload resets React).
  const [restored] = useState(() => readChatState());
  const [isOpen, setIsOpen] = useState(() => restored?.isOpen ?? false);
  const [isClosing, setIsClosing] = useState(false);
  const [hasOpened, setHasOpened] = useState(() => restored?.hasOpened ?? false);
  const [messages, setMessages] = useState(() => restored?.messages ?? []);
  const [agentMode, setAgentMode] = useState(() => getMode());
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [animatingId, setAnimatingId] = useState(null);
  const [loadingSequence, setLoadingSequence] = useState([]);
  const loadingStatus = useCyclingStatus(isTyping, loadingSequence);
  const conversationId = useMemo(
    () => restored?.conversationId || createId('conversation'),
    [restored],
  );
  const inputRef = useRef(null);
  const transcriptRef = useRef(null);
  const closeTimerRef = useRef(null);
  const launcherDragRef = useRef(null);
  const suppressLauncherClickRef = useRef(false);
  const text = UI_TEXT;

  useEffect(() => {
    if (!transcriptRef.current) return;
    transcriptRef.current.scrollTo({
      top: transcriptRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [messages, isTyping]);

  useEffect(() => {
    if (!isOpen) return;
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 180);
    return () => window.clearTimeout(focusTimer);
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const appendAssistantMessage = ({
    text,
    sources = [],
    linkHelper = null,
    quickActions = [],
    isError = false,
    animate = false,
  }) => {
    const botMessage = createMessage('bot', text || UI_TEXT.fallback, {
      sources,
      linkHelper,
      quickActions,
      isError,
    });
    if (animate) {
      setAnimatingId(botMessage.id);
    }
    setMessages((currentMessages) => [...currentMessages, botMessage]);
  };

  const appendErrorMessage = (error) => {
    appendAssistantMessage({
      text: getAgentErrorMessage(error),
      isError: true,
    });
  };

  const appendNormalizedAssistantResponse = (response) => {
    appendAssistantMessage({
      text: response.text || text.fallback,
      sources: response.sources || [],
      linkHelper: response.linkHelper || null,
      quickActions: response.quickActions,
      animate: true,
    });
  };

  // Persist the conversation so a host-page navigation (which reloads the widget) doesn't wipe it.
  useEffect(() => {
    if (!hasOpened && messages.length === 0) return;
    saveChatState({ isOpen, hasOpened, messages, conversationId });
  }, [isOpen, hasOpened, messages, conversationId]);

  // Resume a navigation-based goal after the host page reloaded. If a fresh breadcrumb exists, the
  // widget re-evaluates the same customer goal on the page it just landed on and points out the
  // next relevant step (with navigated:true so the backend won't navigate again). Best-effort and
  // guarded — when there's no breadcrumb (the normal case) nothing happens.
  useEffect(() => {
    const resume = readPageGoalResume();
    if (!resume || !resume.message) return undefined;
    clearPageGoalResume();

    let cancelled = false;
    (async () => {
      // Give the freshly-loaded page a moment to render before snapshotting.
      await new Promise((resolve) => window.setTimeout(resolve, 600));
      if (cancelled) return;
      setIsTyping(true);
      try {
        const snapshot = await requestPageSnapshot();
        if (!snapshot || cancelled) return;
        const response = await sendAgentMessage({
          message: resume.message,
          conversationId: resume.conversationId || conversationId,
          conversationHistory: [],
          pageSnapshot: snapshot,
          pageGoalState: { ...(resume.goalState || {}), navigated: true },
          mode: 'act',
        });
        const actions = response.raw?.pagePlan?.actions;
        if (Array.isArray(actions) && actions.length) {
          const execution = await dispatchPageActions(actions);
          if (!execution.ok) throw new Error('Page action could not be completed');
        }
        if (!cancelled) appendNormalizedAssistantResponse(response);
      } catch {
        /* resume is best-effort; ignore failures */
      } finally {
        if (!cancelled) setIsTyping(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // Run once on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openWidget = () => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    setIsClosing(false);
    setIsOpen(true);

    if (!hasOpened) {
      setMessages([createMessage('bot', text.welcome)]);
      setHasOpened(true);
    }
  };

  const closeWidget = () => {
    if (!isOpen || isClosing) {
      return;
    }

    setIsClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      setIsOpen(false);
      setIsClosing(false);
      closeTimerRef.current = null;
    }, 210);
  };

  const refreshConversation = () => {
    setIsTyping(false);
    setMessages([]);
    setLoadingSequence([]);
    clearAllWidgetState();
  };

  const sendMessage = async (value = inputValue) => {
    const trimmedMessage = value.trim();

    if (!trimmedMessage || isTyping) {
      return;
    }

    const conversationHistory = buildConversationHistory(messages);
    setMessages((currentMessages) => [...currentMessages, createMessage('user', trimmedMessage)]);
    setInputValue('');

    setLoadingSequence(selectLoadingSequence({ message: trimmedMessage, hasFiles: false, mode: agentMode }));
    setIsTyping(true);

    try {
      // Multi-step same-page goal loop. Each step: snapshot → backend infers the customer goal and
      // returns a safe plan → run the actions (scroll/highlight/open document) and WAIT for the host
      // page to confirm before rendering. Loops only while the backend asks to ('continue'); stops
      // on a finished plan, on a safe navigation (the page reloads and the goal resumes), or after
      // MAX_STEPS.
      const MAX_STEPS = 4;
      let pageSnapshot = await requestPageSnapshot();
      let goalState = null;
      let response = null;

      // Page context (text, headings, links) from cache or fresh DOM extraction. ASK answers from
      // it; ACT matches its links when the bank has no site index.
      const cached = getSiteContext();
      let siteContext = cached && cached.ctx?.url === window.location.href ? cached.ctx : null;
      if (!siteContext) {
        siteContext = await requestSiteContext();
        if (siteContext) saveSiteContext(siteContext);
      }

      for (let step = 0; step < MAX_STEPS; step += 1) {
        response = await sendAgentMessage({
          message: trimmedMessage,
          conversationId,
          conversationHistory,
          pageSnapshot,
          pageGoalState: goalState,
          mode: agentMode,
          cacheContext: buildCacheContext(),
          siteContext,
        });

        const plan = response.raw?.pagePlan;
        const actions = plan?.actions;
        if (Array.isArray(actions) && actions.length) {
          const execution = await dispatchPageActions(actions);
          if (!execution.ok) throw new Error('Page action could not be completed');
        }

        // Safe navigation: the host page is about to reload. Save the goal so the widget resumes it
        // on the new page, then stop — this step's answer is already prepared.
        if (plan?.status === 'navigated') {
          savePageGoalResume({
            message: trimmedMessage,
            conversationId,
            goalState: plan.goalState || null,
          });
          break;
        }

        // Stop unless the backend explicitly wants another same-page step.
        if (!pageSnapshot || plan?.status !== 'continue') break;

        // Let the DOM settle, rebuild the snapshot, and continue the goal.
        await new Promise((resolve) => window.setTimeout(resolve, 350));
        pageSnapshot = await requestPageSnapshot();
        goalState = plan.goalState || null;
      }

      // Persist cache-worthy data returned by backend
      if (response.raw?.contactFacts) saveContactFacts(response.raw.contactFacts);
      if (response.raw?.documentIndex) saveDocumentIndex(response.raw.documentIndex);

      appendNormalizedAssistantResponse(response);
    } catch (error) {
      appendErrorMessage(error);
    } finally {
      setIsTyping(false);
    }
  };

  const handleMessageAction = async (action) => {
    if (!action || isTyping) return;
    await sendMessage(action.prompt || action.label);
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    sendMessage();
  };

  const handleLauncherPointerDown = (event) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    launcherDragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, didDrag: false };
  };
  const handleLauncherPointerMove = (event) => {
    const drag = launcherDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 4) drag.didDrag = true;
    if (!drag.didDrag) return;
    suppressLauncherClickRef.current = true;
    const shell = event.currentTarget.closest('.chat-widget-shell');
    const left = Math.max(8, Math.min(innerWidth - 60, event.clientX - 26));
    const top = Math.max(8, Math.min(innerHeight - 60, event.clientY - 26));
    shell.style.left = `clamp(8px, ${left}px, calc(100vw - 60px))`;
    shell.style.top = `clamp(8px, ${top}px, calc(100dvh - 60px))`;
    shell.style.right = 'auto';
    shell.style.bottom = 'auto';
    shell.style.setProperty('--panel-left', `clamp(8px, ${left - 288}px, calc(100vw - 348px))`);
    shell.style.setProperty('--panel-top', `clamp(8px, ${top - 514}px, calc(100dvh - 508px))`);
  };
  const handleLauncherPointerUp = (event) => {
    launcherDragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    setTimeout(() => { suppressLauncherClickRef.current = false; }, 0);
  };

  const handleLauncherClick = () => {
    if (suppressLauncherClickRef.current) {
      return;
    }

    if (isOpen) {
      closeWidget();
      return;
    }

    openWidget();
  };

  return (
    <section
      className={[
        'chat-widget-shell',
        isOpen ? 'chat-widget-shell-open' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-label={text.title}
    >
      {isOpen && (
        <div
          className={[
            'chat-window',
            isClosing ? 'chat-window-closing' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          role="dialog"
          aria-label={text.title}
        >
          <header className="chat-header">
            <div className="chat-avatar" aria-hidden="true">
              <img src={assistantLogo} alt="" />
            </div>
            <div className="chat-heading">
              <h1>{text.title}</h1>
              <div className="chat-status">
                <span aria-hidden="true" />
                {text.online}
              </div>
            </div>
            <div className="chat-header-actions">
              <button
                className="chat-icon-button"
                type="button"
                onClick={refreshConversation}
                aria-label={text.refresh}
                title={text.refresh}
              >
                <RefreshIcon />
              </button>
              <button
                className="chat-icon-button"
                type="button"
                onClick={closeWidget}
                aria-label={text.close}
              >
                <CloseIcon />
              </button>
            </div>
          </header>

          <div className="chat-body">
            <div className="chat-transcript" ref={transcriptRef}>
              {messages.map((message) => (
                <MessageBubble
                  key={message.id}
                  message={message}
                  onAction={handleMessageAction}
                  animate={message.role === 'bot' && message.id === animatingId}
                />
              ))}
              {isTyping && <StatusIndicator status={loadingStatus} />}
            </div>
          </div>

          <form className="chat-input-form" onSubmit={handleSubmit}>
            <div className="mode-toggle" role="group" aria-label="Agent mode">
              <button
                type="button"
                className={`mode-toggle-btn${agentMode === 'ask' ? ' mode-toggle-active' : ''}`}
                onClick={() => { setAgentMode('ask'); setMode('ask'); }}
                disabled={isTyping}
              >
                Ask question
              </button>
              <button
                type="button"
                className={`mode-toggle-btn${agentMode === 'act' ? ' mode-toggle-active' : ''}`}
                onClick={() => { setAgentMode('act'); setMode('act'); }}
                disabled={isTyping}
              >
                Act on site
              </button>
            </div>
            <input
              ref={inputRef}
              value={inputValue}
              onChange={(event) => setInputValue(event.target.value)}
              placeholder={text.placeholder}
              aria-label="Message"
              disabled={isTyping}
            />
            <button
              type="submit"
              className="chat-send-button"
              disabled={!inputValue.trim() || isTyping}
              aria-label={text.send}
            >
              <SendIcon />
            </button>
          </form>
        </div>
      )}

      <button
        type="button"
        className={`chat-launcher ${isOpen ? 'chat-launcher-open' : ''}`}
        onClick={handleLauncherClick}
        onPointerDown={handleLauncherPointerDown}
        onPointerMove={handleLauncherPointerMove}
        onPointerUp={handleLauncherPointerUp}
        onPointerCancel={handleLauncherPointerUp}
        aria-label={isOpen ? text.closeLauncher : text.openLauncher}
        aria-expanded={isOpen}
      >
        <span className="chat-launcher-ring" aria-hidden="true" />
        <img src={assistantLogo} alt="Assistant" />
        {!isOpen && <span className="chat-launcher-badge">1</span>}
      </button>
    </section>
  );
}

export default ChatWidget;
