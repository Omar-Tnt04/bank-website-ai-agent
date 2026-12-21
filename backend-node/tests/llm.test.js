const assert = require('node:assert/strict');
const http = require('node:http');
const { chatJson } = require('../src/services/llm.service');

// Fake Ollama /api/chat.
const seen = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    seen.push({ path: req.url, body: JSON.parse(body) });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ message: { content: '{"ok":true}' } }));
  });
});

server.listen(0, '127.0.0.1', async () => {
  try {
    process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${server.address().port}`;
    assert.equal(await chatJson({ system: 's', user: 'u', model: 'qwen3:14b' }), '{"ok":true}');
    assert.equal(seen[0].path, '/api/chat');
    assert.equal(seen[0].body.model, 'qwen3:14b');
    assert.equal(seen[0].body.format, 'json');
    console.log('llm tests passed');
  } finally {
    server.close();
  }
});
