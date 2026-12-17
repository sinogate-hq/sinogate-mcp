import { IMAGE_WIDGET_DOMAINS } from './image-widget.js'

/** Legacy ChatGPT Apps SDK resource (`openai/outputTemplate`). */
export const VIDEO_WIDGET_URI = 'ui://widget/sinogate-video-preview.html'
export const VIDEO_WIDGET_MIME_TYPE = 'text/html+skybridge'

/** MCP Apps standard resource (`ui.resourceUri`). */
export const VIDEO_MCP_APP_WIDGET_URI = 'ui://widget/sinogate-video-preview-mcp-app.html'
export const VIDEO_MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app'

export const VIDEO_WIDGET_RESOURCE_META = {
  'openai/widgetCSP': {
    connect_domains: [] as string[],
    resource_domains: IMAGE_WIDGET_DOMAINS,
    redirect_domains: IMAGE_WIDGET_DOMAINS,
  },
  'openai/widgetDescription':
    'Plays generated or edited MP4 videos inline with direct open/download and URL copy actions.',
  'openai/widgetPrefersBorder': true,
  ui: {
    csp: {
      connectDomains: [] as string[],
      resourceDomains: IMAGE_WIDGET_DOMAINS,
    },
    prefersBorder: true,
  },
}

/** Same CSP / chrome prefs; served under the MCP Apps MIME. */
export const VIDEO_MCP_APP_RESOURCE_META = {
  ui: {
    csp: {
      connectDomains: [] as string[],
      resourceDomains: IMAGE_WIDGET_DOMAINS,
    },
    prefersBorder: true,
  },
}

export function videoToolMeta(invoking: string, invoked: string) {
  return {
    // Legacy hosts (ChatGPT Apps SDK era) read this field → skybridge resource.
    'openai/outputTemplate': VIDEO_WIDGET_URI,
    'openai/toolInvocation/invoking': invoking,
    'openai/toolInvocation/invoked': invoked,
    // MCP Apps hosts read this field → mcp-app resource.
    ui: {
      resourceUri: VIDEO_MCP_APP_WIDGET_URI,
    },
  }
}

export const VIDEO_WIDGET_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  :root {
    color-scheme: light dark;
    --bg: #ffffff;
    --card: #f7f7f8;
    --border: rgba(0, 0, 0, 0.1);
    --text: #111827;
    --muted: #6b7280;
    --btn-bg: #111827;
    --btn-fg: #ffffff;
    --btn2-bg: rgba(0, 0, 0, 0.06);
    --btn2-fg: #111827;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #171717;
      --card: #212121;
      --border: rgba(255, 255, 255, 0.12);
      --text: #f3f4f6;
      --muted: #9ca3af;
      --btn-bg: #f3f4f6;
      --btn-fg: #111827;
      --btn2-bg: rgba(255, 255, 255, 0.1);
      --btn2-fg: #f3f4f6;
    }
  }
  html[data-theme="dark"] {
    --bg: #171717;
    --card: #212121;
    --border: rgba(255, 255, 255, 0.12);
    --text: #f3f4f6;
    --muted: #9ca3af;
    --btn-bg: #f3f4f6;
    --btn-fg: #111827;
    --btn2-bg: rgba(255, 255, 255, 0.1);
    --btn2-fg: #f3f4f6;
  }
  html[data-theme="light"] {
    --bg: #ffffff;
    --card: #f7f7f8;
    --border: rgba(0, 0, 0, 0.1);
    --text: #111827;
    --muted: #6b7280;
    --btn-bg: #111827;
    --btn-fg: #ffffff;
    --btn2-bg: rgba(0, 0, 0, 0.06);
    --btn2-fg: #111827;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 10px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--bg);
    color: var(--text);
    overflow-x: hidden;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
    flex-wrap: wrap;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--muted);
  }
  .badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--text);
    font-weight: 600;
    font-size: 12px;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
  }
  .player-wrap {
    background: #000000;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .player-wrap video {
    display: block;
    width: 100%;
    max-height: 400px;
    background: #000000;
  }
  .actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    border-top: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .btn-row {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .btn {
    appearance: none;
    border: none;
    border-radius: 8px;
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: var(--btn-bg);
    color: var(--btn-fg);
  }
  .btn.secondary {
    background: var(--btn2-bg);
    color: var(--btn2-fg);
  }
  .status-box {
    padding: 16px;
    font-size: 13px;
    color: var(--muted);
  }
</style>
</head>
<body>
  <div id="root"><div class="status-box">Loading video preview…</div></div>
<script>
(function () {
  var root = document.getElementById('root');
  var lastKey = '';

  function isZh() {
    var loc = (window.openai && window.openai.locale) || navigator.language || '';
    return /^zh/i.test(loc);
  }

  function applyTheme() {
    var theme = window.openai && window.openai.theme;
    if (theme === 'dark' || theme === 'light') {
      document.documentElement.setAttribute('data-theme', theme);
    }
  }

  function notifyHeight() {
    try {
      var h = Math.ceil(document.documentElement.scrollHeight);
      if (window.openai && typeof window.openai.notifyIntrinsicHeight === 'function' && h > 0) {
        window.openai.notifyIntrinsicHeight(h);
      }
    } catch (_) {}
  }

  function openUrl(url) {
    if (!url) return;
    try {
      if (window.openai && typeof window.openai.openExternal === 'function') {
        window.openai.openExternal({ href: url });
        return;
      }
    } catch (_) {}
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function copyUrl(url, btn, copiedText, origText) {
    if (!url) return;
    var done = function () {
      btn.textContent = copiedText;
      setTimeout(function () { btn.textContent = origText; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done).catch(function () {
        fallbackCopy(url);
        done();
      });
    } else {
      fallbackCopy(url);
      done();
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta);
  }

  function extractPayload(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.structuredContent && typeof raw.structuredContent === 'object') return raw.structuredContent;
    if (raw.id || raw.url || raw.status) return raw;
    return null;
  }

  function render(raw) {
    applyTheme();
    var p = extractPayload(raw);
    if (!p) return;

    var key = JSON.stringify([p.id, p.status, p.ready, p.url]);
    if (key === lastKey) return;
    lastKey = key;

    var zh = isZh();
    var tOpen = zh ? '打开 / 下载视频' : 'Open / Download MP4';
    var tCopy = zh ? '复制链接' : 'Copy URL';
    var tCopied = zh ? '已复制' : 'Copied';
    var tExpire = zh ? '临时链接约 24 小时有效' : 'Temporary link (~24h)';
    var tNotReady = zh ? ('视频状态：' + (p.status || '处理中')) : ('Video status: ' + (p.status || 'processing'));

    root.innerHTML = '';

    var header = document.createElement('div');
    header.className = 'header';
    var meta = document.createElement('div');
    meta.className = 'meta';
    var badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = p.model || p.id || 'MP4 Video';
    meta.appendChild(badge);
    var sub = document.createElement('span');
    sub.textContent = p.url ? tExpire : tNotReady;
    meta.appendChild(sub);
    header.appendChild(meta);
    root.appendChild(header);

    var card = document.createElement('div');
    card.className = 'card';

    if (p.url) {
      var wrap = document.createElement('div');
      wrap.className = 'player-wrap';
      var video = document.createElement('video');
      video.src = p.url;
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.addEventListener('loadedmetadata', notifyHeight);
      wrap.appendChild(video);
      card.appendChild(wrap);

      var actions = document.createElement('div');
      actions.className = 'actions';

      var idSpan = document.createElement('span');
      idSpan.className = 'meta';
      idSpan.textContent = p.id || 'MP4';
      actions.appendChild(idSpan);

      var btns = document.createElement('div');
      btns.className = 'btn-row';

      var openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn';
      openBtn.textContent = tOpen;
      openBtn.addEventListener('click', function () { openUrl(p.open_url || p.url); });
      btns.appendChild(openBtn);

      var copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn secondary';
      copyBtn.textContent = tCopy;
      copyBtn.addEventListener('click', function () { copyUrl(p.url, copyBtn, tCopied, tCopy); });
      btns.appendChild(copyBtn);

      actions.appendChild(btns);
      card.appendChild(actions);
    } else {
      var box = document.createElement('div');
      box.className = 'status-box';
      box.textContent = p.note || tNotReady;
      card.appendChild(box);
    }

    root.appendChild(card);
    requestAnimationFrame(notifyHeight);
  }

  function checkGlobals() {
    if (window.openai && window.openai.toolOutput) {
      render(window.openai.toolOutput);
    }
  }

  checkGlobals();
  window.addEventListener('openai:set_globals', checkGlobals, { passive: true });
  window.addEventListener('message', function (ev) {
    var msg = ev && ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.method === 'ui/notifications/tool-result' && msg.params) {
      render(msg.params.structuredContent || msg.params);
    }
  });
})();
</script>
</body>
</html>`
