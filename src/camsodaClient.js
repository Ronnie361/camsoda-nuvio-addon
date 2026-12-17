import { CATEGORIES, REGION_GENRES } from './config.js';
import { CoalescingCache } from './cache.js';

export class UpstreamBlockedError extends Error {
  constructor(message, { status = 403, url = '' } = {}) {
    super(message);
    this.name = 'UpstreamBlockedError';
    this.status = status;
    this.url = url;
  }
}

export function normalizeMediaUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  return `https://${trimmed.replace(/^\/+/, '')}`;
}

export function sanitizeUsername(username) {
  if (!username || typeof username !== 'string') return '';
  const cleaned = username.trim().replace(/^camsoda:/i, '');
  return /^[a-zA-Z0-9_-]{1,64}$/.test(cleaned) ? cleaned : '';
}

function randomGuestUsername() {
  const num = Math.floor(10000 + Math.random() * 89999);
  return `guest_${num}`;
}

function isCloudflareChallenge(response, bodyText) {
  const cfMitigated = response.headers?.get?.('cf-mitigated') || '';
  if (cfMitigated.toLowerCase().includes('challenge')) {
    return true;
  }
  if (
    response.status === 403 &&
    typeof bodyText === 'string' &&
    (bodyText.includes('challenges.cloudflare.com') ||
      bodyText.includes('Just a moment...') ||
      bodyText.includes('cf-browser-verification'))
  ) {
    return true;
  }
  return false;
}

export class CamSodaClient {
  constructor(envConfig, { fetchImpl = globalThis.fetch, cache = new CoalescingCache() } = {}) {
    this.baseUrl = envConfig.camsodaBaseUrl;
    this.userAgent = envConfig.userAgent;
    this.cookie = envConfig.cookie || '';
    this.catalogCacheTtlMs = envConfig.catalogCacheTtlMs;
    this.streamCacheTtlMs = envConfig.streamCacheTtlMs;
    this.fetchImpl = fetchImpl;
    this.cache = cache;
    // Keeps recently seen catalog room metadata so /meta/:type/:id.json is instant
    this.roomDirectory = new CoalescingCache({ maxEntries: 1000 });
  }

  getHeaders() {
    const headers = {
      'User-Agent': this.userAgent,
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      Referer: `${this.baseUrl}/`,
      Origin: this.baseUrl,
    };
    if (this.cookie) {
      headers.Cookie = this.cookie;
    }
    return headers;
  }

  async fetchJson(url, { timeoutMs = 10000 } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers: this.getHeaders(),
        signal: controller.signal,
      });

      const bodyText = await response.text();
      if (isCloudflareChallenge(response, bodyText)) {
        throw new UpstreamBlockedError(
          'CamSoda returned a Cloudflare anti-bot challenge (HTTP 403). Run this addon from a residential/home network rather than a cloud datacenter IP.',
          { status: response.status, url }
        );
      }

      if (!response.ok) {
        throw new Error(`CamSoda API error (${response.status}) for ${url}`);
      }

      try {
        return JSON.parse(bodyText);
      } catch {
        throw new Error(`CamSoda returned invalid JSON for ${url}`);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  buildBrowseUrl({ categoryKey = 'female', genre = '', page = 1 } = {}) {
    const category = CATEGORIES[categoryKey] || CATEGORIES.female;
    let path = '/api/v1/browse/react';

    if (genre && category.supportsRegions && REGION_GENRES[genre]) {
      path = `/api/v1/browse/react/girls/region/${REGION_GENRES[genre]}`;
    } else if (genre && !REGION_GENRES[genre] && genre !== 'HD' && genre !== 'New') {
      const tagSlug = encodeURIComponent(genre.toLowerCase().replace(/\s+/g, '-'));
      path = `/api/v1/browse/react/tag/${tagSlug}`;
    }

    const params = new URLSearchParams();
    if (category.genderHide) {
      params.set('gender-hide', category.genderHide);
    }
    params.set('p', String(Math.max(1, page)));

    return `${this.baseUrl}${path}?${params.toString()}`;
  }

  rememberRooms(rooms) {
    for (const room of rooms) {
      if (room?.username) {
        this.roomDirectory.set(room.username.toLowerCase(), room, 10 * 60 * 1000);
      }
    }
  }

  getCachedRoom(username) {
    const clean = sanitizeUsername(username);
    if (!clean) return null;
    return this.roomDirectory.get(clean.toLowerCase()) || null;
  }

  normalizeRoom(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const username = sanitizeUsername(raw.username || raw.slug || raw.name || '');
    if (!username) return null;

    const tags = Array.isArray(raw.tags)
      ? raw.tags.map((t) => (typeof t === 'string' ? t : t?.slug || t?.name || '')).filter(Boolean)
      : [];

    return {
      id: raw.id ?? username,
      username,
      displayName: raw.displayName || raw.name || username,
      subjectText: (raw.subjectText || raw.subject || '').trim(),
      connectionCount: Number.isFinite(Number(raw.connectionCount ?? raw.viewers))
        ? Number(raw.connectionCount ?? raw.viewers)
        : 0,
      status: (raw.status || 'online').toLowerCase(),
      gender: (raw.gender || '').toLowerCase(),
      thumbUrl: normalizeMediaUrl(raw.thumbUrl || raw.thumb || ''),
      offlinePictureUrl: normalizeMediaUrl(raw.offlinePictureUrl || raw.thumbUrl || ''),
      isHd: Boolean(raw.hd || raw.isHd || raw.aspectRatio === '16:9'),
      isNew: Boolean(raw.isNew || raw.newModel),
      tags,
    };
  }

  async fetchCatalog({ categoryKey = 'female', genre = '', page = 1 } = {}) {
    const url = this.buildBrowseUrl({ categoryKey, genre, page });
    const cacheKey = `catalog:${url}`;

    const data = await this.cache.getOrLoad(cacheKey, this.catalogCacheTtlMs, () =>
      this.fetchJson(url)
    );

    const rawList = Array.isArray(data?.userList)
      ? data.userList
      : Array.isArray(data?.results)
        ? data.results
        : [];

    let rooms = rawList.map((item) => this.normalizeRoom(item)).filter(Boolean);

    if (genre === 'HD') {
      rooms = rooms.filter((r) => r.isHd);
    } else if (genre === 'New') {
      rooms = rooms.filter((r) => r.isNew);
    }

    this.rememberRooms(rooms);

    return {
      rooms,
      page,
      perPageCount: Number(data?.perPageCount) || rooms.length || 60,
      totalCount: Number(data?.totalCount) || rooms.length,
    };
  }

  async searchRooms(query, { categoryKey = 'all', maxPages = 3 } = {}) {
    const needle = String(query || '').trim().toLowerCase();
    if (!needle) return [];

    const matches = [];
    const seen = new Set();

    for (let page = 1; page <= maxPages; page += 1) {
      const { rooms, perPageCount, totalCount } = await this.fetchCatalog({
        categoryKey,
        page,
      });

      for (const room of rooms) {
        const haystack = [
          room.username,
          room.displayName,
          room.subjectText,
          ...(room.tags || []),
        ]
          .join(' ')
          .toLowerCase();

        if (haystack.includes(needle) && !seen.has(room.username.toLowerCase())) {
          seen.add(room.username.toLowerCase());
          matches.push(room);
        }
      }

      if (rooms.length === 0 || page * perPageCount >= totalCount) {
        break;
      }
    }

    // If no catalog match was found and the query looks like a direct username, check that room directly
    const directUsername = sanitizeUsername(needle);
    if (matches.length === 0 && directUsername) {
      try {
        const roomDetails = await this.fetchRoomStream(directUsername);
        if (roomDetails?.room) {
          matches.push(roomDetails.room);
        }
      } catch {
        // Ignore direct lookup misses during search
      }
    }

    return matches;
  }

  async fetchRoomStream(username) {
    const clean = sanitizeUsername(username);
    if (!clean) {
      throw new Error('Invalid CamSoda username');
    }

    const cacheKey = `stream:${clean.toLowerCase()}`;
    return this.cache.getOrLoad(cacheKey, this.streamCacheTtlMs, async () => {
      const guest = randomGuestUsername();
      const chatUrl = `${this.baseUrl}/api/v1/chat/react/${encodeURIComponent(clean)}?username=${guest}`;

      let chatData = null;
      let chatError = null;
      try {
        chatData = await this.fetchJson(chatUrl);
      } catch (err) {
        if (err instanceof UpstreamBlockedError) throw err;
        chatError = err;
      }

      const streamBlock = chatData?.stream || null;
      const userBlock = chatData?.user || chatData?.chat || null;

      if (streamBlock && (streamBlock.stream_name || streamBlock.edge_servers || streamBlock.private_servers)) {
        return this.formatStreamResponse(clean, streamBlock, userBlock);
      }

      // Fallback to vtoken endpoint (used by yt-dlp)
      const vtokenUrl = `${this.baseUrl}/api/v1/video/vtoken/${encodeURIComponent(clean)}?username=${guest}`;
      try {
        const vtokenData = await this.fetchJson(vtokenUrl);
        return this.formatStreamResponse(clean, vtokenData, userBlock);
      } catch (vtokenErr) {
        if (vtokenErr instanceof UpstreamBlockedError) throw vtokenErr;
        if (chatData) {
          return this.formatStreamResponse(clean, {}, userBlock);
        }
        throw chatError || vtokenErr;
      }
    });
  }

  formatStreamResponse(username, streamData = {}, userBlock = null) {
    const edgeServers = Array.isArray(streamData?.edge_servers)
      ? streamData.edge_servers.filter((s) => typeof s === 'string' && s.trim().length > 0)
      : [];
    const privateServers = Array.isArray(streamData?.private_servers)
      ? streamData.private_servers.filter(Boolean)
      : [];
    const streamName = typeof streamData?.stream_name === 'string' ? streamData.stream_name.trim() : '';
    const token = typeof streamData?.token === 'string' ? streamData.token.trim() : '';

    const cachedRoom = this.getCachedRoom(username);
    const mergedRoom = this.normalizeRoom({
      ...cachedRoom,
      ...(userBlock && typeof userBlock === 'object' ? userBlock : {}),
      username,
      status:
        privateServers.length > 0
          ? 'private'
          : streamName && edgeServers.length > 0
            ? 'online'
            : userBlock?.status || cachedRoom?.status || 'offline',
    });

    if (mergedRoom) {
      this.rememberRooms([mergedRoom]);
    }

    const isPrivate = privateServers.length > 0;
    const isOnline = !isPrivate && Boolean(streamName) && edgeServers.length > 0;

    return {
      username,
      isOnline,
      isPrivate,
      edgeServers,
      streamName,
      token,
      room: mergedRoom,
    };
  }
}
