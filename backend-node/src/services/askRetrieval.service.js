'use strict';
/**
 * Ask mode retrieval pipeline — source-type fit scorer.
 *
 * Classifies a user query into a source type so that Ask mode can:
 *  - Answer contact queries from phones/emails found on the live page
 *  - Redirect form/document/site-navigation queries to Act mode
 *  - Pass catalog/product/branch/general queries through to handleChatMessage
 *
 * Add a new entry to SOURCE_TYPE_PATTERNS to extend coverage.
 */

const SOURCE_TYPES = {
  CONTACT_FACTS:    'contact_facts',
  BRANCH_DIRECTORY: 'branch_directory',
  CATALOG_PRODUCT:  'catalog',
  WEBSITE_PAGE:     'website_page',
  DOCUMENT_INDEX:   'document_index',
  GENERAL:          'general',
};

// Fold accents (NFD) so French matches ASCII patterns generically:
// "médiateur" → "mediateur", "téléphone" → "telephone". Not a per-word table.
const _norm = (text) =>
  String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_\-'`]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Patterns ordered by specificity: first match wins.
const SOURCE_TYPE_PATTERNS = [
  {
    // Bank contact info — phone/address ADJACENT to "bank", or standalone "head office".
    // Requires bank-proximity so "phone on my profile" does NOT match.
    sourceType: SOURCE_TYPES.CONTACT_FACTS,
    pattern: /\b(bank|banque)\b.{0,25}\b(phone|tel|number|address|adresse|email|contact|reach|locate)\b|\b(phone|tel|number|address|adresse|email|contact|reach)\b.{0,25}\b(bank|banque)\b|\b(head\s+office|siege\s+social|siege|headquarter|hotline)\b/i,
    confidence: 0.90,
  },
  {
    // Form/PDF/subscription — requires site navigation → redirect to Act.
    sourceType: SOURCE_TYPES.DOCUMENT_INDEX,
    pattern: /\b(messenger\s+form|abonnement\s+messenger|t[eé]l[eé]charger|formulaire|form\b|pdf\b|subscription form|subscribe\s+form)\b/i,
    confidence: 0.85,
  },
  {
    // Browser simulator / calculator tool — requires site navigation → redirect to Act.
    sourceType: SOURCE_TYPES.WEBSITE_PAGE,
    pattern: /\b(simulator|simulateur|calculat(or|rice|eur)|credit simulator|simulateur\s+cr[eé]dit)\b/i,
    confidence: 0.80,
  },
  {
    // Branch / agency directory — catalog will handle (branch_directory resource).
    sourceType: SOURCE_TYPES.BRANCH_DIRECTORY,
    pattern: /\b(branch|branches|agency|agencies|agence|agences|nearest\s+branch|closest\s+branch|opening hours|horaires)\b/i,
    confidence: 0.85,
  },
  {
    // Product / service info — catalog will handle.
    sourceType: SOURCE_TYPES.CATALOG_PRODUCT,
    pattern: /\b(cr[eé]dit|loan|produit|product|sme|student\s+pack|savings\s+account|current\s+account|digital\s+banking|mobile\s+banking|online\s+banking)\b/i,
    confidence: 0.75,
  },
];

/**
 * Classify a user query into a source type.
 * Returns { sourceType, confidence }.
 */
function detectSourceType(message) {
  const text = _norm(message);
  for (const { sourceType, pattern, confidence } of SOURCE_TYPE_PATTERNS) {
    if (pattern.test(text)) return { sourceType, confidence };
  }
  return { sourceType: SOURCE_TYPES.GENERAL, confidence: 0.50 };
}

/**
 * Answer a contact question from phones/emails extracted from the live page
 * (siteContext.contactFacts). Returns null when the page shows none, so the
 * normal retrieval pipeline answers instead. Never invents contact details.
 */
function buildContactFactsAnswer(message, siteCtx) {
  const facts = (siteCtx && siteCtx.contactFacts) || {};
  const phones = (facts.phones || []).slice(0, 3);
  const emails = (facts.emails || []).slice(0, 2);
  if (!phones.length && !emails.length) return null;
  const lines = ['Contact details shown on this page:'];
  for (const p of phones) lines.push(`- Phone: **${p}**`);
  for (const e of emails) lines.push(`- Email: **${e}**`);
  if (siteCtx.url) lines.push('', `Source: ${siteCtx.url}`);
  return lines.join('\n');
}

module.exports = { SOURCE_TYPES, detectSourceType, buildContactFactsAnswer };
