# Bank Website AI Assistant

An AI assistant you can switch on for **any bank website**. Open the bank's site, click the extension, and a chat widget appears on the page:

- **ASK mode** answers questions from the bank's own public content ("What are the fees on the premium card?").
- **ACT mode** navigates for you: it opens the right page, highlights a section, or downloads a form ("Find the account opening form").

![The assistant navigating to a page, then answering from it](docs/demo.gif)

<sub>Real extension, backend and `qwen3:14b`, recorded on a fictional bank page ("DemoBank") served locally. Sped up 1.8×.</sub>

Answers come only from the site's content, and a guard checks them against that content before they are shown. Everything is free and runs locally: models run in [Ollama](https://ollama.com), so no page content leaves your machine. It can also run with no model at all.

> **Disclaimer:** personal/academic project, not affiliated with any bank. It only reads public pages. It never logs in, submits forms, or touches payments or transfers. Those links are blocked on purpose.

## How it works on any bank site

The assistant works at two levels:

| Level | What you do | What the agent can do |
|---|---|---|
| **Live-page mode** (zero setup) | Enable the extension on the site | Answer from the page you are on and navigate using the links on it |
| **Indexed mode** (one command) | `npm run index:site -- https://www.your-bank.com` | Answer from the whole site and jump to any page or document, with semantic search |

The backend picks the bank automatically from the URL of the page the widget runs on, so one backend serves every bank you index. Indexes are stored in `site-context/<domain>/`.

```mermaid
flowchart TD
    U[User on any bank website] --> W[Widget in Shadow DOM<br/>injected by the Chrome extension]
    W -->|message + live page snapshot| B[Node backend :5000]
    B --> D{site-context/&lt;domain&gt;<br/>indexed?}
    D -- yes --> I[Semantic retrieval<br/>bge-m3 over ask-context / site-index]
    D -- no --> L[Live-page mode<br/>current page text + links]
    I --> M{ASK or ACT}
    L --> M
    M -- ASK --> Q[qwen3:14b writes the answer<br/>then the guard checks it against the evidence]
    M -- ACT --> N[Pick target page or document<br/>unsafe links blocked]
    Q --> W
    N -->|page plan: navigate / highlight / open doc| W
```

## Quick start

**Requirements:** Node 20+ and Chrome or Edge.

```powershell
git clone https://github.com/Omar-Tnt04/bank-website-ai-agent.git
cd bank-website-ai-agent
npm install            # also installs backend-node and widget-agent
copy backend-node\.env.example backend-node\.env
npm run dev
```

Pick a model in `backend-node/.env`. Both options are free:

| Option | Setup | Notes |
|---|---|---|
| **Local model (default)** | Install [Ollama](https://ollama.com), then `ollama pull qwen3:14b` | Runs on your machine; no page content leaves it. A smaller model such as `qwen3:4b` also works; set `ASK_SYNTHESIS_MODEL`. |
| **No model** | `ASK_USE_LLM_SYNTHESIS=false` | Deterministic answers built from the page text. Navigation still works. |

The extension bundle (`widget-injector-extension/dist/widget.js`) is committed, so you only need `npm run build:extension` after you change the widget.

Then load the extension:

1. Use the `widget-injector-extension` folder from your clone, or download `bank-assistant-extension.zip` from the [latest release](https://github.com/Omar-Tnt04/bank-website-ai-agent/releases/latest) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick that folder.
3. Open any bank website, click the extension icon, and choose **Enable on this site**.
4. The assistant button appears in the bottom-right corner. It stays on that site across page loads. Disable it from the same popup.

The popup shows whether the backend on `localhost:5000` is reachable. The extension asks for access **only to the sites you enable**.

### Index a bank for full-site answers (optional)

```powershell
npm run index:site -- https://www.your-bank.com --max-pages 300
```

This crawls the public site with Playwright and writes `ask-context.json`, `ask-exact-context.json` and `site-index.json` to `site-context/your-bank.com/`. The backend picks them up without a restart. Crawled data is git-ignored because the content belongs to the bank.

For better answers on indexed sites, turn on semantic retrieval in `backend-node/.env` (needs Ollama and `ollama pull bge-m3`):

```env
REQUEST_PREPARE_EMBEDDING=true
ASK_USE_SEMANTIC_RETRIEVAL=true
ACT_USE_SEMANTIC_NAVIGATION=true
```

## Safety design

- Runs only on sites the user enables, through a runtime host permission per site.
- The widget lives in an isolated content script and Shadow DOM. The page's CSP is untouched and no remote code is loaded.
- API calls go through the extension service worker, which only allows `POST /api/widget/chat`. The page itself cannot forge requests.
- ACT never follows login, logout, payment, transfer or delete links. It only opens documents on the same site.
- ASK answers that contain numbers or emails missing from the evidence are rejected (anti-hallucination guard).

## Repository structure

```text
backend-node/               Express API: ASK/ACT routing, retrieval, live-page mode, guards
widget-agent/               React chat widget (built into the extension bundle)
widget-injector-extension/  Chrome MV3 extension: popup opt-in, service worker, content script
scripts/                    Site crawler/indexer (Playwright) and test runner
docs/                       Demo recording
site-context/               Per-bank generated indexes (git-ignored)
```

## Tests

```powershell
npm test            # offline unit tests: backend, indexer, widget
npm run test:e2e    # also runs the extension in headless Chromium against a mock API (needs port 5000 free)
```

## Stack

Node.js / Express · React / Vite · Chrome Extension MV3 · Ollama (`qwen3:14b`, `bge-m3`) · Playwright

## License

MIT, see [LICENSE](LICENSE).
