import assert from 'node:assert/strict';
// The widget only links to pages on the site it runs on.
globalThis.location = { hostname: 'www.example-bank.com', origin: 'https://www.example-bank.com' };
import { normalizeAgentResponse } from '../src/services/agentApi.js';

// Legacy payload fields (resource download actions) are ignored: the backend only sends
// assistantMessage, askLink and pagePlan.
const legacy = normalizeAgentResponse({
  success: true,
  assistantMessage: 'I found your Credit Card Limit Notice.',
  data: { actions: [{ type: 'download_pdf', label: 'Download PDF', downloadUrl: '/resources/download/x' }] },
});
assert.equal(legacy.text, 'I found your Credit Card Limit Notice.');
assert.equal(legacy.quickActions.length, 0);

// ── A valid backend askLink is authoritative: source-line parsing must NOT replace it ──
// The backend chose the link from the SAME evidence pack that produced the answer; the
// widget's "Source:" line fallback exists only for responses that carry no askLink.
{
  const withAskLink = normalizeAgentResponse({
    success: true,
    assistantMessage:
      "La banque en ligne est le service à distance de la banque.\n" +
      'Source: ask-exact-context.json — https://example-bank.com/produits/credit-start-presentation.php',
    askLink: {
      url: 'https://example-bank.com/services-banque-en-ligne',
      sourceType: 'exact_chunk',
      reason: 'top_exact_chunk',
      derivedFrom: 'selected_evidence',
    },
  });
  assert.equal(withAskLink.linkHelper.url, 'https://example-bank.com/services-banque-en-ligne');
  assert.equal(withAskLink.linkHelper.sourceType, 'exact_chunk');

  // No backend askLink → the source-line fallback still works (non-regression).
  const withoutAskLink = normalizeAgentResponse({
    success: true,
    assistantMessage: 'Réponse.\nSource: ask-context.json — https://example-bank.com/nos-agences-en-tunisie',
  });
  assert.equal(withoutAskLink.linkHelper.url, 'https://example-bank.com/nos-agences-en-tunisie');

  // An invalid/off-domain backend askLink is rejected, and the fallback takes over.
  const badAskLink = normalizeAgentResponse({
    success: true,
    assistantMessage: 'Réponse.\nSource: ask-context.json — https://example-bank.com/contact',
    askLink: { url: 'https://evil.example/bank', sourceType: 'exact_chunk' },
  });
  assert.equal(badAskLink.linkHelper.url, 'https://example-bank.com/contact');
}

console.log('widget agentApi tests passed');
