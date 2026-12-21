'use strict';
// Any-bank support: per-request site domain + live-page mode for sites with no index.
const assert = require('node:assert/strict');
const { domainFromUrl, currentDomain, runWithDomain, isSameSite } = require('../src/services/siteDomain.service');
const { normalizeSiteContext, siteContextEvidence, matchLiveLink } = require('../src/services/siteContext.service');
const { buildContactFactsAnswer } = require('../src/services/askRetrieval.service');

// Domain resolution
assert.equal(domainFromUrl('https://www.bank.example/accounts?x=1'), 'bank.example');
assert.equal(domainFromUrl('not a url'), '');
assert.equal(domainFromUrl('http://localhost:5173/'), '', 'single-label hosts are not site folders');
runWithDomain('bank.example', () => {
  assert.equal(currentDomain(), 'bank.example');
  assert.ok(isSameSite('https://online.bank.example/login'));
  assert.ok(!isSameSite('https://bank.example.evil.com/'));
  assert.ok(!isSameSite('https://other.example/'));
});

// Live page → evidence + navigation
const ctx = normalizeSiteContext({
  url: 'https://www.bank.example/',
  title: 'Bank Example',
  headings: [{ level: 1, text: 'Everyday banking' }],
  textBlocks: ['Our savings account pays 3% interest per year with no monthly fees.', 'Home loans up to 25 years.'],
  links: [
    { text: 'Savings accounts', href: 'https://www.bank.example/savings' },
    { text: 'Log in', href: 'https://www.bank.example/login' },
  ],
  downloadLinks: [{ text: 'Account opening form', href: 'https://www.bank.example/form.pdf', fileType: 'pdf' }],
  contactFacts: { phones: ['+1 555 0100'], emails: ['help@bank.example'] },
});

const ev = siteContextEvidence('what interest does the savings account pay?', ctx);
assert.equal(ev.url, 'https://www.bank.example/');
assert.ok(/3% interest/.test(ev.chunks[0]), 'most relevant chunk first');

assert.equal(matchLiveLink('open savings accounts', ctx).url, 'https://www.bank.example/savings');
const doc = matchLiveLink('download the account opening form', ctx);
assert.ok(doc.isDoc && doc.url.endsWith('form.pdf'));
assert.equal(matchLiveLink('open the login page', ctx), null, 'never navigates to login/payment links');
assert.equal(matchLiveLink('quantum physics', ctx), null);

// Contact answers come only from the page, never from hardcoded facts
assert.ok(/\+1 555 0100/.test(buildContactFactsAnswer('bank phone?', ctx)));
assert.equal(buildContactFactsAnswer('bank phone?', normalizeSiteContext({ url: 'https://x.example/' })), null);

console.log('liveSite: all assertions passed');
