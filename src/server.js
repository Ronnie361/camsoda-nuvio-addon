import express from 'express';
import cors from 'cors';
import {
  decodeUserConfig,
  getCategoryByCatalogId,
  loadEnvConfig,
  normalizeUserConfig,
} from './config.js';
import { CamSodaClient, UpstreamBlockedError, sanitizeUsername } from './camsodaClient.js';
import { buildManifest } from './manifest.js';
import { buildStreams, mapRoomToMeta, mapRoomToMetaPreview } from './mappers.js';
import { HlsProxy } from './hlsProxy.js';
import { LOGO_SVG, renderConfigurePage } from './configurePage.js';

export function resolvePublicBaseUrl(req, envConfig) {
  if (envConfig.addonUrl) {
    return envConfig.addonUrl;
  }

  const forwardedProto = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const forwardedHost = (req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const proto = forwardedProto || req.protocol || 'http';
  const host = forwardedHost || req.get('host') || `localhost:${envConfig.port}`;
  return `${proto}://${host}`;
}

export function parseExtraArgs(rawExtra = '') {
  if (!rawExtra) return {};
  const cleaned = String(rawExtra).replace(/\.json$/i, '');
  const params = new URLSearchParams(cleaned);
  const result = {};
  for (const [key, value] of params.entries()) {
    result[key] = value;
  }
  return result;
}

export function createApp({
  envConfig = loadEnvConfig(),
  client = null,
  hlsProxy = null,
} = {}) {
  const app = express();
  app.set('trust proxy', true);
  app.use(cors());

  const camsodaClient = client || new CamSodaClient(envConfig);
  const proxy = hlsProxy || new HlsProxy(envConfig);

  function getUserConfig(configParam) {
    return configParam
      ? decodeUserConfig(configParam, { enableHlsProxy: envConfig.enableHlsProxy })
      : normalizeUserConfig({}, { enableHlsProxy: envConfig.enableHlsProxy });
  }

  function sendJson(res, payload, { maxAge = 0 } = {}) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (maxAge > 0) {
      res.setHeader('Cache-Control', `public, max-age=${maxAge}`);
    } else {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
    res.json(payload);
  }

  // Health check
  app.get('/health', (_req, res) => {
    sendJson(res, {
      status: 'ok',
      addon: 'camsoda-nuvio-addon',
      hlsProxyEnabled: envConfig.enableHlsProxy,
    });
  });

  // Inline SVG logo
  app.get('/assets/logo.svg', (_req, res) => {
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(LOGO_SVG);
  });

  // Root & configure UI
  app.get('/', (_req, res) => {
    res.redirect('/configure');
  });

  const handleConfigure = (req, res) => {
    const userConfig = getUserConfig(req.params.config);
    const publicBaseUrl = resolvePublicBaseUrl(req, envConfig);
    const html = renderConfigurePage({
      userConfig,
      publicBaseUrl,
      enableHlsProxy: envConfig.enableHlsProxy,
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  };

  app.get('/configure', handleConfigure);
  app.get('/:config/configure', handleConfigure);

  // Manifest endpoint
  const handleManifest = (req, res) => {
    const userConfig = getUserConfig(req.params.config);
    const publicBaseUrl = resolvePublicBaseUrl(req, envConfig);
    const manifest = buildManifest(userConfig, { publicBaseUrl });
    sendJson(res, manifest, { maxAge: 300 });
  };

  app.get('/manifest.json', handleManifest);
  app.get('/:config/manifest.json', handleManifest);

  // Catalog endpoint
  const handleCatalog = async (req, res) => {
    const { type } = req.params;
    const rawId = (req.params.id || '').replace(/\.json$/i, '');
    const extra = parseExtraArgs(req.params.extra || '');

    if (type !== 'tv') {
      sendJson(res, { metas: [] });
      return;
    }

    const category = getCategoryByCatalogId(rawId);
    if (!category) {
      sendJson(res, { metas: [] });
      return;
    }

    const userConfig = getUserConfig(req.params.config);
    const skip = Math.max(0, Number.parseInt(extra.skip || '0', 10) || 0);
    const genre = extra.genre || '';
    const search = (extra.search || '').trim();

    try {
      let rooms;
      if (search) {
        rooms = await camsodaClient.searchRooms(search, { categoryKey: category.key });
        rooms = rooms.slice(skip, skip + 60);
      } else {
        const estimatedPerPage = 60;
        const page = Math.floor(skip / estimatedPerPage) + 1;
        const result = await camsodaClient.fetchCatalog({
          categoryKey: category.key,
          genre,
          page,
        });
        rooms = result.rooms;
      }

      const filtered = rooms.filter((room) => {
        if (userConfig.hidePrivate && room.status && room.status !== 'online' && room.status !== 'public') {
          return false;
        }
        if (userConfig.minViewers > 0 && room.connectionCount < userConfig.minViewers) {
          return false;
        }
        return true;
      });

      sendJson(
        res,
        { metas: filtered.map((room) => mapRoomToMetaPreview(room)) },
        { maxAge: 30 }
      );
    } catch (err) {
      if (err instanceof UpstreamBlockedError) {
        console.warn(`[catalog] ${err.message}`);
      } else {
        console.error('[catalog] error:', err.message);
      }
      sendJson(res, { metas: [] });
    }
  };

  app.get('/catalog/:type/:id.json', handleCatalog);
  app.get('/catalog/:type/:id/:extra.json', handleCatalog);
  app.get('/:config/catalog/:type/:id.json', handleCatalog);
  app.get('/:config/catalog/:type/:id/:extra.json', handleCatalog);

  // Meta endpoint
  const handleMeta = async (req, res) => {
    const { type } = req.params;
    const rawId = (req.params.id || '').replace(/\.json$/i, '');

    if (type !== 'tv' || !rawId.startsWith('camsoda:')) {
      sendJson(res, { meta: null });
      return;
    }

    const username = sanitizeUsername(rawId);
    if (!username) {
      sendJson(res, { meta: null });
      return;
    }

    try {
      let room = camsodaClient.getCachedRoom(username);
      if (!room) {
        const streamInfo = await camsodaClient.fetchRoomStream(username);
        room = streamInfo.room;
      }
      if (!room) {
        sendJson(res, { meta: null });
        return;
      }

      sendJson(
        res,
        { meta: mapRoomToMeta(room, { camsodaBaseUrl: envConfig.camsodaBaseUrl }) },
        { maxAge: 30 }
      );
    } catch (err) {
      if (err instanceof UpstreamBlockedError) {
        console.warn(`[meta] ${err.message}`);
      } else {
        console.error('[meta] error:', err.message);
      }
      // Return minimal fallback meta so Nuvio can still open the room details page
      sendJson(res, {
        meta: mapRoomToMeta(
          {
            username,
            displayName: username,
            status: 'online',
            subjectText: '',
            connectionCount: 0,
            tags: [],
          },
          { camsodaBaseUrl: envConfig.camsodaBaseUrl }
        ),
      });
    }
  };

  app.get('/meta/:type/:id.json', handleMeta);
  app.get('/:config/meta/:type/:id.json', handleMeta);

  // Stream endpoint
  const handleStream = async (req, res) => {
    const { type } = req.params;
    const rawId = (req.params.id || '').replace(/\.json$/i, '');

    if (type !== 'tv' || !rawId.startsWith('camsoda:')) {
      sendJson(res, { streams: [] });
      return;
    }

    const username = sanitizeUsername(rawId);
    if (!username) {
      sendJson(res, { streams: [] });
      return;
    }

    const userConfig = getUserConfig(req.params.config);
    const publicBaseUrl = resolvePublicBaseUrl(req, envConfig);

    try {
      const streamInfo = await camsodaClient.fetchRoomStream(username);
      const streams = buildStreams(streamInfo, {
        userConfig,
        envConfig,
        publicBaseUrl,
        hlsProxy: envConfig.enableHlsProxy ? proxy : null,
      });
      sendJson(res, { streams }, { maxAge: 10 });
    } catch (err) {
      if (err instanceof UpstreamBlockedError) {
        console.warn(`[stream] ${err.message}`);
      } else {
        console.error('[stream] error:', err.message);
      }
      sendJson(res, { streams: [] });
    }
  };

  app.get('/stream/:type/:id.json', handleStream);
  app.get('/:config/stream/:type/:id.json', handleStream);

  // Optional HMAC-signed HLS proxy endpoints
  if (envConfig.enableHlsProxy) {
    app.get('/proxy/hls', (req, res) => {
      const publicBaseUrl = resolvePublicBaseUrl(req, envConfig);
      return proxy.handlePlaylistRequest(req, res, publicBaseUrl);
    });

    app.get('/proxy/seg', (req, res) => proxy.handleSegmentRequest(req, res));
  }

  return app;
}
