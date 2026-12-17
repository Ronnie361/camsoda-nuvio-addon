import { CATEGORIES, encodeUserConfig } from './config.js';
import { ADDON_VERSION } from './manifest.js';

export const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#18122B"/>
      <stop offset="100%" stop-color="#090711"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#FF3D7F"/>
      <stop offset="100%" stop-color="#7B2CBF"/>
    </linearGradient>
  </defs>
  <rect width="256" height="256" rx="56" fill="url(#bg)"/>
  <circle cx="128" cy="128" r="76" fill="none" stroke="url(#accent)" stroke-width="14"/>
  <polygon points="108,92 168,128 108,164" fill="#FFFFFF"/>
  <circle cx="192" cy="64" r="14" fill="#FF3D7F"/>
</svg>`;

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderConfigurePage({ userConfig, publicBaseUrl, enableHlsProxy }) {
  const initialEncoded = encodeUserConfig(userConfig);
  const initialManifestUrl = `${publicBaseUrl}/${initialEncoded}/manifest.json`;

  const categoryCheckboxes = Object.values(CATEGORIES)
    .map((cat) => {
      const checked = userConfig.categories.includes(cat.key) ? 'checked' : '';
      return `
        <label class="chip">
          <input type="checkbox" name="categories" value="${escapeHtml(cat.key)}" ${checked} />
          <span>${escapeHtml(cat.name.replace('CamSoda · ', ''))}</span>
        </label>
      `;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>CamSoda Live · Nuvio Addon Configuration</title>
  <style>
    :root {
      --bg: #0b0a12;
      --card: #141320;
      --border: #27253d;
      --text: #f3f4f8;
      --muted: #a1a3b8;
      --accent: #ff3d7f;
      --accent2: #7b2cbf;
      --ok: #22c55e;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at top right, #1f1433 0%, var(--bg) 55%);
      color: var(--text);
      min-height: 100vh;
      padding: 28px 16px 48px;
    }
    .wrap {
      max-width: 720px;
      margin: 0 auto;
    }
    header {
      display: flex;
      align-items: center;
      gap: 16px;
      margin-bottom: 24px;
    }
    .logo {
      width: 56px;
      height: 56px;
      border-radius: 14px;
      flex-shrink: 0;
    }
    h1 {
      margin: 0;
      font-size: 1.5rem;
      letter-spacing: -0.02em;
    }
    .subtitle {
      margin: 4px 0 0;
      color: var(--muted);
      font-size: 0.92rem;
    }
    .badge {
      display: inline-block;
      margin-left: 8px;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.72rem;
      font-weight: 700;
      background: rgba(255, 61, 127, 0.18);
      color: #ff7aa8;
      border: 1px solid rgba(255, 61, 127, 0.35);
      vertical-align: middle;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 20px;
      margin-bottom: 16px;
    }
    .card h2 {
      margin: 0 0 12px;
      font-size: 1rem;
      font-weight: 600;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 9px 14px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: #1b192b;
      cursor: pointer;
      user-select: none;
      font-size: 0.92rem;
    }
    .chip input { accent-color: var(--accent); }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 14px;
    }
    .field label {
      display: block;
      font-size: 0.85rem;
      color: var(--muted);
      margin-bottom: 6px;
    }
    select, input[type="number"], input[type="text"] {
      width: 100%;
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: #1b192b;
      color: var(--text);
      font-size: 0.93rem;
    }
    .toggles {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-top: 14px;
    }
    .toggle {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 0.92rem;
      cursor: pointer;
    }
    .toggle input { accent-color: var(--accent); width: 16px; height: 16px; }
    .url-box {
      display: flex;
      gap: 8px;
      margin-bottom: 12px;
    }
    .url-box input {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.84rem;
    }
    .btn {
      border: 0;
      border-radius: 10px;
      padding: 10px 16px;
      font-weight: 600;
      font-size: 0.9rem;
      cursor: pointer;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      white-space: nowrap;
    }
    .btn-primary {
      background: linear-gradient(135deg, var(--accent), var(--accent2));
      color: #fff;
    }
    .btn-secondary {
      background: #232138;
      color: var(--text);
      border: 1px solid var(--border);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
    }
    .status {
      font-size: 0.85rem;
      color: var(--ok);
      min-height: 1.2em;
    }
    ol {
      margin: 0;
      padding-left: 20px;
      color: var(--muted);
      line-height: 1.65;
      font-size: 0.9rem;
    }
    code {
      background: #201e33;
      padding: 2px 6px;
      border-radius: 6px;
      color: #e9d5ff;
      font-size: 0.84rem;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <img class="logo" src="/assets/logo.svg" alt="CamSoda Live logo" />
      <div>
        <h1>CamSoda Live <span class="badge">18+</span> <span class="badge">v${escapeHtml(ADDON_VERSION)}</span></h1>
        <p class="subtitle">Nuvio &amp; Stremio Addon for live public CamSoda rooms</p>
      </div>
    </header>

    <div class="card">
      <h2>Catalog Categories</h2>
      <div class="chips">
        ${categoryCheckboxes}
      </div>
    </div>

    <div class="card">
      <h2>Playback &amp; Filters</h2>
      <div class="grid">
        <div class="field">
          <label for="streamMode">Stream Delivery Mode</label>
          <select id="streamMode">
            <option value="both" ${userConfig.streamMode === 'both' ? 'selected' : ''} ${enableHlsProxy ? '' : 'disabled'}>Direct + Proxied HLS (Recommended)</option>
            <option value="direct" ${userConfig.streamMode === 'direct' ? 'selected' : ''}>Direct HLS Only (Mobile / Android TV / Desktop)</option>
            <option value="proxy" ${userConfig.streamMode === 'proxy' ? 'selected' : ''} ${enableHlsProxy ? '' : 'disabled'}>Proxied HLS Only (Smart TV / Tizen / webOS)</option>
          </select>
        </div>
        <div class="field">
          <label for="minViewers">Minimum Viewers (0 = show all)</label>
          <input id="minViewers" type="number" min="0" max="100000" step="10" value="${escapeHtml(userConfig.minViewers)}" />
        </div>
      </div>
      <div class="toggles">
        <label class="toggle">
          <input id="includeLowLatency" type="checkbox" ${userConfig.includeLowLatency ? 'checked' : ''} />
          <span>Include Low-Latency HLS (<code>index.ll.m3u8</code>) alongside standard HLS</span>
        </label>
        <label class="toggle">
          <input id="hidePrivate" type="checkbox" ${userConfig.hidePrivate ? 'checked' : ''} />
          <span>Hide rooms currently in private / ticket shows from catalogs</span>
        </label>
      </div>
    </div>

    <div class="card">
      <h2>Install in Nuvio</h2>
      <div class="url-box">
        <input id="manifestUrl" type="text" readonly value="${escapeHtml(initialManifestUrl)}" />
        <button id="copyBtn" class="btn btn-primary" type="button">Copy URL</button>
      </div>
      <div class="actions">
        <a id="stremioLink" class="btn btn-secondary" href="#">Open via stremio://</a>
        <span id="copyStatus" class="status"></span>
      </div>
    </div>

    <div class="card">
      <h2>How to Add to Nuvio</h2>
      <ol>
        <li>Choose your categories and playback options above.</li>
        <li>Click <strong>Copy URL</strong> to copy your manifest link.</li>
        <li>In <strong>Nuvio</strong>, open <code>Settings → Addons → Add Addon</code>.</li>
        <li>Paste the manifest URL and tap <strong>Install Addon</strong>.</li>
      </ol>
    </div>
  </div>

  <script>
    const baseUrl = ${JSON.stringify(publicBaseUrl)};
    const manifestInput = document.getElementById('manifestUrl');
    const stremioLink = document.getElementById('stremioLink');
    const copyBtn = document.getElementById('copyBtn');
    const copyStatus = document.getElementById('copyStatus');

    function encodeBase64Url(obj) {
      const json = JSON.stringify(obj);
      const bytes = new TextEncoder().encode(json);
      let binary = '';
      bytes.forEach((b) => { binary += String.fromCharCode(b); });
      return btoa(binary).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
    }

    function updateUrl() {
      const checked = Array.from(document.querySelectorAll('input[name="categories"]:checked'))
        .map((el) => el.value);
      const cfg = {
        categories: checked.length ? checked : ['female'],
        streamMode: document.getElementById('streamMode').value,
        includeLowLatency: document.getElementById('includeLowLatency').checked,
        minViewers: Math.max(0, parseInt(document.getElementById('minViewers').value || '0', 10) || 0),
        hidePrivate: document.getElementById('hidePrivate').checked,
      };
      const encoded = encodeBase64Url(cfg);
      const url = baseUrl + '/' + encoded + '/manifest.json';
      manifestInput.value = url;
      if (url.toLowerCase().startsWith('https://')) {
        stremioLink.style.display = 'inline-flex';
        stremioLink.href = 'stremio://' + url.slice(8);
      } else {
        stremioLink.style.display = 'none';
      }
    }

    document.querySelectorAll('input, select').forEach((el) => {
      if (el !== manifestInput) {
        el.addEventListener('change', updateUrl);
        el.addEventListener('input', updateUrl);
      }
    });

    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(manifestInput.value);
        copyStatus.textContent = 'Manifest URL copied to clipboard.';
      } catch {
        manifestInput.select();
        document.execCommand('copy');
        copyStatus.textContent = 'Manifest URL selected & copied.';
      }
      setTimeout(() => { copyStatus.textContent = ''; }, 3000);
    });

    updateUrl();
  </script>
</body>
</html>`;
}
