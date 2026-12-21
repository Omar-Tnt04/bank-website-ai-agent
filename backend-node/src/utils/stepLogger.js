'use strict';
/**
 * Dual-mode console logger.
 *
 * STEP_LOGS=true  → only clean [STEP] step lines reach the terminal.
 * STEP_LOGS=false → all existing verbose debug output (unchanged behavior).
 *
 * Reads env at call time — no restart needed to toggle.
 */

const { AsyncLocalStorage } = require('async_hooks');
const { appendTrace, getTraceIdForJob } = require('../services/traceBuffer.service');

const _bool = (name) =>
  ['1', 'true', 'yes', 'on'].includes(String(process.env[name] || '').trim().toLowerCase());

const isStepLogMode = () => _bool('STEP_LOGS');
const isDebugMode = () => _bool('DEBUG_AGENT_ROUTING');

// Step trace verbosity. Default 'simple' → the widget/terminal trace shows ONLY the compact
// [ASK]/[PREP]/[RETRIEVE]/[GENERATE]/[DONE] lines (emitted via simpleStep). Set
// TRACE_MODE=debug (or DEBUG_AGENT_ROUTING=true) to keep every verbose stepLog line.
// Instrumentation is untouched — this only decides which lines are printed/buffered.
const traceMode = () => (String(process.env.TRACE_MODE || 'simple').trim().toLowerCase() || 'simple');
const isSimpleTrace = () => isStepLogMode() && traceMode() === 'simple' && !isDebugMode();

// Stores the current traceId for the async execution chain (request or job).
const _traceCtx = new AsyncLocalStorage();

function _ts() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * stepLog — always printed in step-log mode.
 * start.js whitelists the [STEP] prefix so it reaches the terminal from subprocesses.
 *
 *   stepLog('Route', 'DOM fast path')
 *   → [STEP] [18:57:01] Route: DOM fast path
 *
 * Also appends to the trace buffer when a traceId is active in the current
 * async context (set via runWithTrace) or supplied via { jobId }.
 */
function stepLog(label, message, { jobId } = {}) {
  // Simple trace: hide every verbose/legacy step line. The compact [TAG] lines
  // (simpleStep) become the only trace. Full lines still print in debug mode.
  if (isSimpleTrace()) return;
  const line = `[${_ts()}] ${label}: ${message}`;
  console.log(`[STEP] ${line}`);

  // Resolve traceId: async context first (request chain), jobId mapping second (browser jobs).
  const traceId = _traceCtx.getStore() || (jobId ? getTraceIdForJob(jobId) : null);
  if (traceId) appendTrace(traceId, line);
}

/**
 * simpleStep — compact, bracketed trace line printed ONLY in simple step-log mode.
 *   simpleStep('PREP', 'lang=fr embedding=bge-m3 embeddingMs=5037')
 *   → [STEP] [PREP] lang=fr embedding=bge-m3 embeddingMs=5037
 * No timestamp/label colon (kept intentionally short for the widget). In debug or
 * non-step-log mode it is a no-op, so call sites can emit both stepLog (full) and simpleStep.
 */
function simpleStep(tag, message, { jobId } = {}) {
  if (!isSimpleTrace()) return;
  const line = `[${tag}] ${message}`;
  console.log(`[STEP] ${line}`);
  const traceId = _traceCtx.getStore() || (jobId ? getTraceIdForJob(jobId) : null);
  if (traceId) appendTrace(traceId, line);
}

/**
 * runWithTrace — runs fn inside a named async context so that all stepLog calls
 * within it (including nested async callbacks) automatically append to the trace buffer.
 *
 *   runWithTrace(traceId, () => someAsyncWork())
 */
function runWithTrace(traceId, fn) {
  return _traceCtx.run(traceId, fn);
}

/**
 * debugLog — printed only when NOT in step-log mode, or when DEBUG_AGENT_ROUTING=true.
 * Drop-in replacement for raw console.log('[PREFIX] ...') calls.
 */

/**
 * errorLog — always printed; compact in step-log mode, full in debug mode.
 */

module.exports = { isStepLogMode, stepLog, simpleStep, runWithTrace };
