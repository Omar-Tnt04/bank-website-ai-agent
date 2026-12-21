import { widgetRuntime, widgetStorage, widgetFetch } from './widgetRuntime.js';
const DEFAULT_AGENT_API_URL = 'http://localhost:5000/api/widget/chat';
const GENERIC_ERROR_MESSAGE = 'Sorry, an error occurred. Please try again.';
const FORBIDDEN_BACKEND_PORTS = new Set(['8000', '11434']);
const FORBIDDEN_BACKEND_PATHS = [
  '/agent/analyze',
  '/agent/decide',
  '/api/generate',
  '/resources',
];

const getWindowOrigin = () =>
  typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : DEFAULT_AGENT_API_URL;



export class AgentApiError extends Error {
  constructor(message, { status = 0, data = null } = {}) {
    super(message);
    this.name = 'AgentApiError';
    this.status = status;
    this.data = data;
  }

  get isAuthError() {
    return this.status === 401 || this.status === 403;
  }
}

const assertBackendEndpoint = (value) => {
  const endpoint = (value || DEFAULT_AGENT_API_URL).trim() || DEFAULT_AGENT_API_URL;
  const parsed = new URL(endpoint, getWindowOrigin());
  const normalizedPath = parsed.pathname.toLowerCase();

  if (
    FORBIDDEN_BACKEND_PORTS.has(parsed.port) ||
    FORBIDDEN_BACKEND_PATHS.some((path) => normalizedPath.includes(path))
  ) {
    throw new AgentApiError(
      'VITE_AGENT_API_URL must point to the Node.js backend, not the AI service, Ollama, or resource server.',
    );
  }

  return parsed.href;
};

const getChatEndpoint = () => {
  if (widgetRuntime.apiUrl) return `${widgetRuntime.apiUrl}/api/widget/chat`;
  // 1. Build-time env var takes highest priority (set in .env for production builds).
  const envUrl = (import.meta.env || {}).VITE_AGENT_API_URL;
  if (envUrl) return assertBackendEndpoint(envUrl);
  // 2. Runtime apiUrl query param — set by the extension/loader from widget-config.js.
  //    Allows switching backend URLs (e.g. HTTPS tunnels) without rebuilding the widget.
  try {
    if (typeof window !== 'undefined') {
      const paramBase = new URLSearchParams(window.location.search).get('apiUrl');
      if (paramBase) {
        const origin = new URL(paramBase).origin;
        return assertBackendEndpoint(`${origin}/api/widget/chat`);
      }
    }
  } catch { /* fall through */ }
  // 3. Hardcoded default for local dev.
  return assertBackendEndpoint(DEFAULT_AGENT_API_URL);
};

const getBackendBaseUrl = () => {
  try {
    return new URL(getChatEndpoint()).origin;
  } catch {
    return new URL(DEFAULT_AGENT_API_URL).origin;
  }
};

const toAbsoluteBackendUrl = (value) => {
  if (!value || typeof value !== 'string') {
    return null;
  }

  if (/^https?:\/\//i.test(value)) {
    try {
      const parsed = new URL(value);
      return parsed.origin === getBackendBaseUrl() ? parsed.href : null;
    } catch {
      return null;
    }
  }

  if (value.startsWith('/')) {
    return `${getBackendBaseUrl()}${value}`;
  }

  return `${getBackendBaseUrl()}/${value.replace(/^\/+/, '')}`;
};

async function parseJson(response) {
  return response.json().catch(() => ({}));
}

async function postJson(url, body) {
  const response = await widgetFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await parseJson(response);

  if (!response.ok) {
    throw new AgentApiError(
      data?.message || GENERIC_ERROR_MESSAGE,
      { status: response.status, data },
    );
  }

  if (data?.success === false) {
    throw new AgentApiError(data.message || GENERIC_ERROR_MESSAGE, {
      status: response.status,
      data,
    });
  }

  return data;
}

const firstString = (values) =>
  values.find((value) => typeof value === 'string' && value.trim())?.trim() || '';



const DEBUG_PAYLOAD_KEY_RE =
  /"(?:actionName|assistantMessage|confidence|documentTypeDetected|extractedFields|finalPayload|missingFields|quickActions|suggestedOptions|toolInput)"\s*:/i;

const looksLikeJsonPayload = (value = '') => {
  const trimmed = String(value || '').trim();

  if (!trimmed) {
    return false;
  }

  if (DEBUG_PAYLOAD_KEY_RE.test(trimmed)) {
    return true;
  }

  if (!/^[{[][\s\S]*[}\]]$/.test(trimmed)) {
    return false;
  }

  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
};

const stripDebugBlocks = (value = '') =>
  String(value || '')
    .replace(/```([a-z0-9_-]*)\s*\n([\s\S]*?)```/gi, (match, language, body) => {
      const normalizedLanguage = String(language || '').toLowerCase();

      if (
        ['json', 'jsonc'].includes(normalizedLanguage) ||
        looksLikeJsonPayload(body)
      ) {
        return '';
      }

      return match;
    })
    .replace(/^\s*(?:json|debug|raw response|tool input)\s*:\s*$/gim, '')
    .trim();

const extractAssistantTextFromJson = (value = '') => {
  const trimmed = String(value || '').trim();

  if (!/^[{[]/.test(trimmed)) {
    return '';
  }

  try {
    const parsed = JSON.parse(trimmed);
    const data = parsed?.data || {};
    return firstString([
      parsed?.assistantMessage,
      data?.assistantMessage,
      data?.ai?.assistantMessage,
      parsed?.reply,
      parsed?.content,
      data?.message,
      data?.content,
      data?.messageText,
      parsed?.message,
    ]);
  } catch {
    return '';
  }
};

const sanitizeAssistantText = (value = '') => {
  const rawText = String(value || '').trim();
  const extractedText = extractAssistantTextFromJson(rawText);
  const text = extractedText || rawText;
  const withoutDebugBlocks = stripDebugBlocks(text);

  return looksLikeJsonPayload(withoutDebugBlocks) ? '' : withoutDebugBlocks;
};

// ── Source parsing ─────────────────────────────────────────────────────────────
// Backend appends human "Source:" lines to the answer text, e.g.
//   Source: ask-context.json — https://bank.com/... | https://bank.com/...
//   Source: catalog.json (id=qr-merchant-payment-receipt, category=payment_receipt)
// We strip these from the visible answer and turn them into structured chips so the
// bubble stays clean and long URLs never render as raw text.
const SOURCE_LINE_RE = /^[ \t>*-]*source\s*:/i;

const titleCase = (value = '') =>
  String(value || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (word.length <= 2 ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');

const idToTitle = (id = '') => titleCase(String(id || '').replace(/[-_]+/g, ' '));

const prettifyFromUrl = (url = '') => {
  try {
    const parsed = new URL(url);
    let segment = parsed.pathname.split('/').filter(Boolean).pop() || parsed.hostname;
    segment = segment
      .replace(/\.[a-z0-9]+$/i, '')       // drop extension (.php)
      .replace(/[-_]?presentation$/i, '') // drop trailing "presentation"
      .replace(/[-_]+/g, ' ')
      .trim();
    if (!segment) segment = parsed.hostname.replace(/^www\./, '');
    return titleCase(segment);
  } catch {
    return url;
  }
};

const parseSourceLine = (line) => {
  const body = line.replace(SOURCE_LINE_RE, '').trim();

  const catalog = body.match(/catalog\.json\s*\(([^)]*)\)/i);
  if (catalog) {
    const attrs = {};
    for (const pair of catalog[1].split(',')) {
      const [key, ...rest] = pair.split('=');
      if (key) attrs[key.trim()] = rest.join('=').trim();
    }
    const label = attrs.id ? idToTitle(attrs.id) : attrs.category ? idToTitle(attrs.category) : 'Catalog';
    return [{ type: 'catalog', label, id: attrs.id || undefined, category: attrs.category || undefined }];
  }

  const urls = body.match(/https?:\/\/[^\s|]+/g) || [];
  if (urls.length) {
    const type = /ask-context/i.test(body) ? 'ask-context' : 'url';
    return urls.map((url) => ({ type, label: prettifyFromUrl(url), url }));
  }

  const label = body.replace(/^(ask-context\.json|catalog\.json)\s*[—:-]*/i, '').trim();
  return label ? [{ type: 'unknown', label: titleCase(label.slice(0, 40)) }] : [];
};

const normalizeStructuredSources = (list = []) =>
  list
    .map((entry) => {
      const str = String(entry || '');
      if (/^catalog\.json:/i.test(str)) {
        const id = str.replace(/^catalog\.json:/i, '');
        return { type: 'catalog', label: idToTitle(id), id };
      }
      const ask = str.match(/^ask-context\.json:(.*)$/i);
      if (ask) {
        const value = ask[1];
        return /^https?:/i.test(value)
          ? { type: 'ask-context', label: prettifyFromUrl(value), url: value }
          : { type: 'ask-context', label: titleCase(value) };
      }
      if (/^https?:/i.test(str)) return { type: 'url', label: prettifyFromUrl(str), url: str };
      return str ? { type: 'unknown', label: titleCase(str.slice(0, 40)) } : null;
    })
    .filter(Boolean);

// A bare homepage/root URL (e.g. https://bank.com/) is not a useful citation — drop it so
// chips stay relevant ([Reclamation] [Contact] instead of [Reclamation] [Contact] [Bank]).
const isUsefulSource = (source) => {
  if (!source || !source.url) return true; // catalog / label-only chips always kept
  try {
    const path = new URL(source.url).pathname.replace(/\/+$/, '');
    return path.length > 0;
  } catch {
    return true;
  }
};

const dedupeSources = (sources = []) => {
  const seen = new Set();
  return sources.filter((source) => {
    if (!isUsefulSource(source)) return false;
    const key = source.url || `${source.type}:${source.label}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

// ── Helpful-link helper ──────────────────────────────────────────────────────
// The widget no longer renders raw source chips. Instead it picks the single most
// useful public page/document on the current site from the parsed sources and offers one navigation
// button. Sources stay on the message for debugging/audit; only the UI changes.
// Same site as the page the widget runs on (www / subdomains included).
const siteHost = () => (typeof location !== 'undefined' ? location.hostname : '').replace(/^www\./i, '').toLowerCase();

const isAllowedNavUrl = (url) => {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const site = siteHost();
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && Boolean(site) &&
      (host === site || host.endsWith(`.${site}`));
  } catch {
    return false;
  }
};

const isDocUrl = (url = '') => /\.(pdf|docx?|xlsx?|pptx?)(?:$|[?#])/i.test(url);

// UI-only labelling (not retrieval). Small map for common banking slugs; generic title-case
// otherwise. Nothing here affects which evidence was retrieved.
const KNOWN_PAGE_LABELS = {
  'services-banque': 'Services bancaires',
  cartes: 'Cartes',
  carte: 'Cartes',
  reclamation: 'Réclamation',
  contact: 'Contact',
};

const pageNameFromUrl = (url = '') => {
  try {
    const parsed = new URL(url);
    const slug = (parsed.pathname.split('/').filter(Boolean).pop() || '')
      .toLowerCase()
      .replace(/\.[a-z0-9]+$/, '')
      .replace(/[-_]?presentation$/, '');
    if (!slug) return '';
    if (/document|utile/.test(slug)) return '__DOCS__';
    if (KNOWN_PAGE_LABELS[slug]) return KNOWN_PAGE_LABELS[slug];
    return titleCase(slug.replace(/[-_]+/g, ' '));
  } catch {
    return '';
  }
};

const linkHelperLabel = (url, isDoc, lang) => {
  if (isDoc) return lang === 'fr' ? 'Ouvrir le document' : 'Open document';
  const name = pageNameFromUrl(url);
  if (name === '__DOCS__') return lang === 'fr' ? 'Ouvrir les documents utiles' : 'Open useful documents';
  if (!name) return lang === 'fr' ? 'Ouvrir la page' : 'Open page';
  return lang === 'fr' ? `Ouvrir la page ${name}` : `Open ${name} page`;
};

// FR/EN detection from the answer text (label localization only — user language == answer language).
const detectAnswerLang = (text = '') =>
  /\b(vous|pour|votre|num[eé]ro|adresse|r[eé]clamation|carte|compte|ouvrir|avec|les|des)\b|[éèàçêùîô]/i.test(text)
    ? 'fr'
    : 'en';

// Backend-authoritative ASK link: the server already ranked the selected evidence and
// chose the useful-link URL. Trust it (validated) instead of re-guessing from source order.
const buildLinkHelperFromBackend = (askLink, lang = 'en') => {
  if (!askLink || !askLink.url || !isAllowedNavUrl(askLink.url)) return null;
  const isDoc = isDocUrl(askLink.url);
  return {
    label: linkHelperLabel(askLink.url, isDoc, lang),
    url: askLink.url,
    action: isDoc ? 'open_document' : 'navigate',
    sourceType: askLink.sourceType || 'ask',
    reason: askLink.reason || '',
    lang,
  };
};

// Pick the single best public page/document to offer. Returns null when only
// catalog entries (no user-facing URL) or root/homepage URLs exist.
const buildLinkHelper = (sources = [], lang = 'en') => {
  const best = sources.find(
    (source) =>
      source.url &&
      isAllowedNavUrl(source.url) &&
      (source.type === 'ask-context' || source.type === 'url'),
  );
  if (!best) return null;
  const isDoc = isDocUrl(best.url);
  return {
    label: linkHelperLabel(best.url, isDoc, lang),
    url: best.url,
    action: isDoc ? 'open_document' : 'navigate',
    sourceType: best.type,
    reason: best.label,
    lang,
  };
};

// Click behavior:
//  - documents open in a new tab (project convention for PDFs)
//  - PAGE links navigate the SAME tab. Never window.open / _blank for pages.
// Navigation is validated by the content script on the host page.
export const openHelpfulLink = (linkHelper) => {
  if (!linkHelper || !linkHelper.url || !isAllowedNavUrl(linkHelper.url)) return;
  const { url } = linkHelper;

  if (linkHelper.action === 'open_document') {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }

  if (widgetRuntime.page) widgetRuntime.page.navigate(url);
  else window.location.assign(url);
};

// Split assistant text into { text (Source: lines removed), sources[] }.
export const parseAssistantSources = (text = '') => {
  const kept = [];
  const sources = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (SOURCE_LINE_RE.test(line)) sources.push(...parseSourceLine(line));
    else kept.push(line);
  }
  const cleaned = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text: cleaned, sources: dedupeSources(sources) };
};





















export function normalizeAgentResponse(response) {
  const rawText = sanitizeAssistantText(firstString([response?.assistantMessage, response?.message]));

  // Strip inline "Source:" lines into structured chips; fall back to structured
  // response.sources when the text carried none.
  const { text, sources: parsedSources } = parseAssistantSources(rawText);
  const structured = Array.isArray(response?.sources) ? response.sources : [];
  const sources = parsedSources.length ? parsedSources : normalizeStructuredSources(structured);

  // Prefer the backend's ASK link (derived from the ranked selected evidence) over
  // guessing from source-line order.
  const backendLink = buildLinkHelperFromBackend(response?.askLink, detectAnswerLang(text));
  const linkHelper = backendLink || buildLinkHelper(sources, detectAnswerLang(text));

  return { text, sources, linkHelper, quickActions: [], raw: response };
}

export async function sendAgentMessage({
  message,
  conversationId,
  conversationHistory = [],
  pageSnapshot = null,
  pageGoalState = null,
  mode = 'ask',
  cacheContext = null,
  siteContext = null,
}) {
  const data = await postJson(toAbsoluteBackendUrl(getChatEndpoint()), {
    message,
    conversationId,
    conversationHistory,
    pageSnapshot,
    pageGoalState,
    mode,
    cacheContext,
    siteContext,
    clientCapabilities: widgetRuntime.page ? { contentScript: true } : undefined,
  });

  return normalizeAgentResponse(data);
}

// Direct calls stay inside the isolated content script; the host page cannot forge actions.
export async function requestPageSnapshot() { return widgetRuntime.page?.snapshot() || null; }
export async function requestSiteContext() { return widgetRuntime.page?.context() || null; }
export async function dispatchPageActions(actions) {
  return widgetRuntime.page?.actions(actions) || { ok: false, dispatched: false };
}

// Resume breadcrumb: when a safe navigation reloads the host page (and the widget with it), we
// stash the in-flight goal in sessionStorage so the widget can pick the goal back up on the new
// page and point out the next relevant step. Short TTL — a stale breadcrumb is ignored.
const PAGE_GOAL_RESUME_KEY = 'agent_widget_page_goal_resume';
const PAGE_GOAL_RESUME_TTL_MS = 30_000;

export function savePageGoalResume(data) {
  try {
    if (typeof window === 'undefined' || !widgetStorage()) return;
    widgetStorage().setItem(
      PAGE_GOAL_RESUME_KEY,
      JSON.stringify({ ...data, ts: Date.now() }),
    );
  } catch {
    /* localStorage unavailable — resume simply won't happen. */
  }
}

export function readPageGoalResume() {
  try {
    if (typeof window === 'undefined' || !widgetStorage()) return null;
    const raw = widgetStorage().getItem(PAGE_GOAL_RESUME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (!parsed.ts || Date.now() - parsed.ts > PAGE_GOAL_RESUME_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearPageGoalResume() {
  try {
    if (typeof window === 'undefined' || !widgetStorage()) return;
    widgetStorage().removeItem(PAGE_GOAL_RESUME_KEY);
  } catch {
    /* ignore */
  }
}





// ---------------------------------------------------------------------------------------------
// Chat and goal state use private extension session storage per tab, or localStorage in preview.
const CHAT_STATE_KEY = 'agent_widget_chat_state';
const CHAT_STATE_TTL_MS = 60 * 60 * 1000;

export function saveChatState(state) {
  try {
    if (typeof window === 'undefined' || !widgetStorage()) return;
    widgetStorage().setItem(
      CHAT_STATE_KEY,
      JSON.stringify({ ...state, ts: Date.now() }),
    );
    if (state.pendingBrowserJob) {
      console.log('[AGENT_WIDGET_APP] saveChatState: pending job saved, jobId=', state.pendingBrowserJob.jobId, 'isOpen=', state.isOpen);
    }
  } catch {
    /* localStorage unavailable — persistence simply won't happen. */
  }
}

export function readChatState() {
  try {
    if (typeof window === 'undefined' || !widgetStorage()) return null;
    const raw = widgetStorage().getItem(CHAT_STATE_KEY);
    console.log('[AGENT_WIDGET_APP] readChatState: localStorage key exists =', raw ? 'yes' : 'no');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (!parsed.ts || Date.now() - parsed.ts > CHAT_STATE_TTL_MS) {
      console.log('[AGENT_WIDGET_APP] readChatState: state expired or missing ts');
      return null;
    }
    console.log('[AGENT_WIDGET_APP] readChatState: pendingBrowserJob =', parsed.pendingBrowserJob ? JSON.stringify(parsed.pendingBrowserJob) : 'none', '| isOpen =', parsed.isOpen);
    return parsed;
  } catch {
    return null;
  }
}



// Clear only widget-owned keys in the configured storage.
export function clearAllWidgetState() {
  try {
    if (typeof window === 'undefined' || !widgetStorage()) return;
    const storage = widgetStorage();
    const removed = [];
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key && key.startsWith('agent_widget_')) {
        storage.removeItem(key);
        removed.push(key);
      }
    }
    console.log('[AGENT_WIDGET_APP] clearAllWidgetState: removed', removed.length, 'keys:', removed.join(', ') || '(none)');
  } catch {
    /* ignore */
  }
}

if (typeof window !== 'undefined') {
  window.__agentWidgetReset = clearAllWidgetState;
}









export const getAgentErrorMessage = () => GENERIC_ERROR_MESSAGE;
