importScripts('widget-config.js');
let configPromise;
// Only our own content script (injected on sites the user enabled in the popup) can message
// the worker; web pages cannot reach chrome.runtime without externally_connectable.
function allowedSender(sender) {
  try {
    const url = new URL(sender.url);
    return sender.id === chrome.runtime.id && sender.tab?.id >= 0 && sender.frameId === 0 &&
      ['https:', 'http:'].includes(url.protocol);
  } catch { return false; }
}
const baseHost = (host) => host.toLowerCase().replace(/^www\./, '');
function sameSite(target, sender) {
  const site = baseHost(new URL(sender.url).hostname);
  const host = baseHost(target.hostname);
  return host === site || host.endsWith(`.${site}`);
}
function normalizeApi(value) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Invalid API origin');
  if (!(url.protocol === 'https:' && url.hostname.endsWith('.trycloudflare.com')) &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '5000')) {
    throw new Error('API host is not permitted');
  }
  return url.origin;
}
async function getConfig() {
  if (!configPromise) configPromise = (async () => {
    // The isolated worker can reach localhost directly; no tunnel or page CORS is needed.
    for (const origin of ['http://127.0.0.1:5000', 'http://localhost:5000']) {
      try {
        const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(1200), cache: 'no-store', credentials: 'omit', redirect: 'error' });
        const health = response.ok ? await response.json() : null;
        if (health?.success === true && health.service === 'Website AI Agent Backend') return { apiUrl: origin };
      } catch { /* Fall back to widget-config.js (e.g. a remote/tunnelled backend). */ }
    }
    return { apiUrl: normalizeApi(globalThis.__AGENT_WIDGET_CONFIG__.apiUrl) };
  })();
  return configPromise;
}
function allowedPath(path, method) {
  return method === 'POST' && path === '/api/widget/chat';
}
async function handle(message, sender) {
  const key = `tab:${sender.tab.id}`;
  if (message.type === 'AGENT_WIDGET_OPEN_DOCUMENT') {
    const target = new URL(message.url);
    if (target.protocol !== 'https:' || !sameSite(target, sender) || target.username || target.password ||
        !/\.(pdf|docx?|xlsx?)$/i.test(target.pathname) || /login|payment|virement|supprimer/i.test(target.href)) throw new Error('Document URL is not permitted');
    await chrome.tabs.create({ url: target.href, openerTabId: sender.tab.id });
    return { ok: true };
  }
  if (message.type === 'AGENT_WIDGET_INIT') {
    const [config, saved] = await Promise.all([getConfig(), chrome.storage.session.get(key)]);
    return { ok: true, config, storage: saved[key] || {} };
  }
  if (message.type === 'AGENT_WIDGET_STORAGE') {
    if (!message.values || typeof message.values !== 'object' || Array.isArray(message.values) ||
        JSON.stringify(message.values).length > 2000000 ||
        Object.entries(message.values).some(([k,v]) => !k.startsWith('agent_widget_') || typeof v !== 'string')) throw new Error('Invalid widget state');
    await chrome.storage.session.set({ [key]: message.values });
    return { ok: true };
  }
  if (message.type !== 'AGENT_WIDGET_API') throw new Error('Unknown request');
  const { apiUrl } = await getConfig();
  const url = new URL(message.url);
  const method = message.method || 'GET';
  if (url.origin !== apiUrl || url.username || url.password || url.hash || url.search || !allowedPath(url.pathname, method)) throw new Error('API route is not permitted');
  if (message.body != null && (typeof message.body !== 'string' || message.body.length > 2000000)) throw new Error('Invalid API body');
  // Only JSON is returned to the widget. No remote scripts or page-controlled proxy URLs.
  const response = await fetch(url.href, {
    method, headers: { 'Content-Type': 'application/json' },
    ...(method === 'POST' ? { body: message.body } : {}),
    credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(120000),
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 16000000) throw new Error('API response too large');
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { ok: true, status: response.status, headers: { 'Content-Type': response.headers.get('content-type') || 'application/octet-stream' }, body: btoa(binary) };
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!allowedSender(sender)) { respond({ ok: false, error: 'Sender is not the assistant content script' }); return false; }
  // Model-backed requests can exceed MV3's idle interval. Only keep this worker awake
  // while an authorized request is pending, with a bounded network timeout above.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
  handle(message, sender).then(respond, error => respond({ ok: false, error: error.message }))
    .finally(() => clearInterval(keepAlive));
  return true;
});
chrome.tabs.onRemoved.addListener(tabId => { chrome.storage.session.remove(`tab:${tabId}`); });
