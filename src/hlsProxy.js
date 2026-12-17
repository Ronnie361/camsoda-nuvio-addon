import crypto from 'node:crypto';
import net from 'node:net';

const DEFAULT_TTL_SECONDS = 4 * 60 * 60; // 4 hours

function isPrivateOrLocalHostname(hostname) {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === '0.0.0.0' ||
    lower === '::1'
  ) {
    return true;
  }

  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split('.').map(Number);
    if (
      parts[0] === 10 ||
      parts[0] === 127 ||
      parts[0] === 0 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168)
    ) {
      return true;
    }
  } else if (ipVersion === 6) {
    return true; // Disallow raw IPv6 literals for upstream HLS proxy
  }

  return false;
}

export function isAllowedUpstreamUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return false;
    if (isPrivateOrLocalHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export class HlsProxy {
  constructor(envConfig, { fetchImpl = globalThis.fetch } = {}) {
    this.secret = envConfig.proxySigningSecret;
    this.userAgent = envConfig.userAgent;
    this.camsodaBaseUrl = envConfig.camsodaBaseUrl;
    this.fetchImpl = fetchImpl;
  }

  sign(targetUrl, exp) {
    return crypto
      .createHmac('sha256', this.secret)
      .update(`${exp}:${targetUrl}`)
      .digest('base64url');
  }

  verify(targetUrl, expStr, sig) {
    if (!targetUrl || !expStr || !sig) return false;
    const exp = Number.parseInt(expStr, 10);
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
      return false;
    }
    if (!isAllowedUpstreamUrl(targetUrl)) {
      return false;
    }
    const expected = this.sign(targetUrl, exp);
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expBuf);
  }

  createSignedUrl(publicBaseUrl, endpoint, targetUrl, ttlSeconds = DEFAULT_TTL_SECONDS) {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const sig = this.sign(targetUrl, exp);
    const params = new URLSearchParams({
      url: targetUrl,
      exp: String(exp),
      sig,
    });
    return `${publicBaseUrl}${endpoint}?${params.toString()}`;
  }

  createPlaylistUrl(publicBaseUrl, targetUrl) {
    return this.createSignedUrl(publicBaseUrl, '/proxy/hls', targetUrl);
  }

  createSegmentUrl(publicBaseUrl, targetUrl) {
    return this.createSignedUrl(publicBaseUrl, '/proxy/seg', targetUrl);
  }

  rewritePlaylist(playlistText, sourceUrl, publicBaseUrl) {
    const resolveAndWrap = (uri) => {
      const trimmed = uri.trim();
      if (!trimmed) return trimmed;
      let absoluteUrl;
      try {
        absoluteUrl = new URL(trimmed, sourceUrl).toString();
      } catch {
        return trimmed;
      }
      if (!isAllowedUpstreamUrl(absoluteUrl)) {
        return trimmed;
      }
      const isNestedPlaylist = /\.m3u8(\?|$)/i.test(absoluteUrl);
      return isNestedPlaylist
        ? this.createPlaylistUrl(publicBaseUrl, absoluteUrl)
        : this.createSegmentUrl(publicBaseUrl, absoluteUrl);
    };

    return playlistText
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith('#')) {
          return line.replace(/URI="([^"]+)"/g, (_match, uri) => `URI="${resolveAndWrap(uri)}"`);
        }
        return resolveAndWrap(trimmed);
      })
      .join('\n');
  }

  getUpstreamHeaders() {
    return {
      'User-Agent': this.userAgent,
      Referer: `${this.camsodaBaseUrl}/`,
      Origin: this.camsodaBaseUrl,
      Accept: '*/*',
    };
  }

  async handlePlaylistRequest(req, res, publicBaseUrl) {
    const { url, exp, sig } = req.query;
    if (!this.verify(String(url || ''), String(exp || ''), String(sig || ''))) {
      res.status(403).json({ error: 'Invalid or expired proxy signature' });
      return;
    }

    try {
      const upstream = await this.fetchImpl(String(url), {
        headers: this.getUpstreamHeaders(),
      });

      if (!upstream.ok) {
        res.status(upstream.status).send(`Upstream playlist error (${upstream.status})`);
        return;
      }

      const text = await upstream.text();
      const rewritten = this.rewritePlaylist(text, String(url), publicBaseUrl);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.send(rewritten);
    } catch (err) {
      res.status(502).json({ error: 'Failed to proxy HLS playlist', detail: err.message });
    }
  }

  async handleSegmentRequest(req, res) {
    const { url, exp, sig } = req.query;
    if (!this.verify(String(url || ''), String(exp || ''), String(sig || ''))) {
      res.status(403).json({ error: 'Invalid or expired proxy signature' });
      return;
    }

    try {
      const upstream = await this.fetchImpl(String(url), {
        headers: this.getUpstreamHeaders(),
      });

      if (!upstream.ok) {
        res.status(upstream.status).send(`Upstream segment error (${upstream.status})`);
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'video/mp2t';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=30');

      const buffer = Buffer.from(await upstream.arrayBuffer());
      res.send(buffer);
    } catch (err) {
      res.status(502).json({ error: 'Failed to proxy HLS segment', detail: err.message });
    }
  }
}
