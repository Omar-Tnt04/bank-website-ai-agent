require('dotenv').config();


const boolEnv = (name, fallback) => {
  if (process.env[name] === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(process.env[name]).trim().toLowerCase());
};

const env = {
  port: process.env.PORT || 5000,
  backendDebugBoot: boolEnv('BACKEND_DEBUG_BOOT', false),
  debugAgentRouting: boolEnv('DEBUG_AGENT_ROUTING', false),
  // Per-request terminal logging: off | summary | verbose. Default summary (one line/request).
  requestLogMode: ['off', 'summary', 'verbose'].includes(
    String(process.env.REQUEST_LOG_MODE || 'summary').trim().toLowerCase(),
  )
    ? String(process.env.REQUEST_LOG_MODE || 'summary').trim().toLowerCase()
    : 'summary',
  // Compact step logging
  stepLogs: boolEnv('STEP_LOGS', false),
};

module.exports = env;
