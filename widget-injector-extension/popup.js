// Per-site opt-in: the assistant only runs on bank websites the user enables here.
// Enabling grants host access for that site and registers the content script, so the
// widget comes back after every navigation (ACT mode navigates the page).
const $ = (id) => document.getElementById(id);

function sitePatterns(url) {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const isIp = /^[\d.]+$/.test(host) || host === 'localhost';
  return {
    id: `site-${host}`,
    host,
    origins: isIp ? [`${url.origin}/*`] : [`*://${host}/*`, `*://*.${host}/*`],
  };
}

async function backendStatus() {
  for (const origin of ['http://localhost:5000', 'http://127.0.0.1:5000']) {
    try {
      const res = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(1500), cache: 'no-store' });
      if (res.ok) return true;
    } catch { /* try next */ }
  }
  return false;
}

async function main() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let url;
  try { url = new URL(tab?.url || ''); } catch { url = null; }
  if (!url || !['https:', 'http:'].includes(url.protocol)) {
    $('site').textContent = '—';
    $('toggle').textContent = 'Open a bank website first';
    return;
  }
  const site = sitePatterns(url);
  $('site').textContent = site.host;

  backendStatus().then((ok) => {
    $('dot').className = `dot ${ok ? 'ok' : 'bad'}`;
    $('backend').textContent = ok ? 'Backend online (localhost:5000)' : 'Backend offline — run npm run dev';
  });

  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [site.id] });
  const enabled = registered.length > 0 && await chrome.permissions.contains({ origins: site.origins });
  const button = $('toggle');
  button.disabled = false;
  button.textContent = enabled ? 'Disable on this site' : 'Enable on this site';
  button.className = enabled ? 'secondary' : '';
  $('hint').textContent = enabled
    ? 'The assistant opens on every page of this site.'
    : 'Grants access to this site only. Nothing runs on sites you have not enabled.';

  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      if (enabled) {
        await chrome.scripting.unregisterContentScripts({ ids: [site.id] }).catch(() => {});
        await chrome.permissions.remove({ origins: site.origins });
        await chrome.tabs.reload(tab.id);
      } else {
        // Must run inside the click (user gesture) for Chrome to show the permission prompt.
        if (!await chrome.permissions.request({ origins: site.origins })) { button.disabled = false; return; }
        await chrome.scripting.unregisterContentScripts({ ids: [site.id] }).catch(() => {});
        await chrome.scripting.registerContentScripts([{
          id: site.id, matches: site.origins, js: ['dist/widget.js'],
          runAt: 'document_idle', persistAcrossSessions: true,
        }]);
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['dist/widget.js'] });
      }
      window.close();
    } catch (error) {
      $('hint').textContent = `Failed: ${error.message}`;
      button.disabled = false;
    }
  });
}

main();
