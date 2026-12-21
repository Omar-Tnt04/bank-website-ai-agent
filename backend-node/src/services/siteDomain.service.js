'use strict';

// Which bank website the current request is about. The widget sends the live page URL
// (siteContext.url); every site-context lookup (ask-context, site-index, semantic caches)
// reads currentDomain(), so one backend serves any number of indexed bank sites.
const { AsyncLocalStorage } = require('async_hooks');

const als = new AsyncLocalStorage();

function domainFromUrl(value) {
  try {
    const host = new URL(String(value || '')).hostname.toLowerCase().replace(/^www\./, '');
    // Used as a folder name under site-context/ — allow plain hostnames only.
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : '';
  } catch {
    return '';
  }
}

/** Domain of the page the user is on, else TARGET_URL (CLI scripts/tests), else ''. */
function currentDomain() {
  return als.getStore()?.domain || domainFromUrl(process.env.TARGET_URL);
}

function runWithDomain(domain, fn) {
  return als.run({ domain }, fn);
}

/** Express middleware: bind the request to the domain of the page it came from. */
function withSiteDomain(req, _res, next) {
  const domain = domainFromUrl(req.body?.siteContext?.url || req.body?.pageSnapshot?.url);
  if (!domain) return next();
  return als.run({ domain }, next);
}

/** True when the domain is on the same site (www / subdomains included). */
function isSameSite(url, domain = currentDomain()) {
  const host = domainFromUrl(url);
  return Boolean(domain && host && (host === domain || host.endsWith(`.${domain}`)));
}

module.exports = { currentDomain, withSiteDomain, isSameSite, domainFromUrl, runWithDomain };
