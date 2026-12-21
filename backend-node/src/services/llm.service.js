// One JSON-mode chat call for every LLM use in the backend: local Ollama at OLLAMA_BASE_URL
// (free, runs on your machine). With ASK_USE_LLM_SYNTHESIS=false no model is needed at all.
async function chatJson({ system, user, model, maxTokens = 400, timeoutMs = 30000 }) {
  const base = String(process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      stream: false,
      format: 'json',
      // think:false stops qwen3 reasoning tokens from eating the JSON response.
      think: false,
      // Keep the model resident between requests (cold reload is ~25s for qwen3:14b).
      keep_alive: process.env.OLLAMA_KEEP_ALIVE || '30m',
      options: { temperature: 0, num_predict: maxTokens },
    }),
  });
  if (!res.ok) throw new Error(`ollama http ${res.status}`);
  return String((await res.json())?.message?.content || '');
}

module.exports = { chatJson };
