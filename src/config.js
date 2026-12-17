import crypto from 'node:crypto';

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const CATEGORIES = Object.freeze({
  female: {
    id: 'camsoda_female',
    key: 'female',
    name: 'CamSoda · Female',
    genderHide: 'c,t,m',
    supportsRegions: true,
  },
  couple: {
    id: 'camsoda_couple',
    key: 'couple',
    name: 'CamSoda · Couples',
    genderHide: 'f,t,m',
    supportsRegions: false,
  },
  male: {
    id: 'camsoda_male',
    key: 'male',
    name: 'CamSoda · Male',
    genderHide: 'c,t,f',
    supportsRegions: false,
  },
  trans: {
    id: 'camsoda_trans',
    key: 'trans',
    name: 'CamSoda · Trans',
    genderHide: 'c,f,m',
    supportsRegions: false,
  },
  all: {
    id: 'camsoda_all',
    key: 'all',
    name: 'CamSoda · All Live',
    genderHide: '',
    supportsRegions: false,
  },
});

export const REGION_GENRES = Object.freeze({
  'North America': 'usa',
  Europe: 'europe',
  'Eastern Europe': 'eastern-europe',
  'Central / South America': 'central-south-america',
  Asia: 'asia',
});

export const TAG_GENRES = Object.freeze([
  'HD',
  'New',
  'Latina',
  'Brunette',
  'Blonde',
  'Asian',
  'Curvy',
  'Petite',
  'Interactive Toy',
]);

export const DEFAULT_USER_CONFIG = Object.freeze({
  categories: ['female', 'couple', 'male', 'trans'],
  streamMode: 'both',
  includeLowLatency: true,
  minViewers: 0,
  hidePrivate: true,
});

const VALID_STREAM_MODES = new Set(['both', 'direct', 'proxy']);

export function loadEnvConfig(env = process.env) {
  const port = Number.parseInt(env.PORT || '7000', 10);
  const catalogCacheTtlMs = Number.parseInt(env.CATALOG_CACHE_TTL_MS || '45000', 10);
  const streamCacheTtlMs = Number.parseInt(env.STREAM_CACHE_TTL_MS || '15000', 10);

  return {
    port: Number.isFinite(port) && port > 0 ? port : 7000,
    host: env.HOST || '0.0.0.0',
    addonUrl: (env.ADDON_URL || '').replace(/\/+$/, ''),
    camsodaBaseUrl: (env.CAMSODA_BASE_URL || 'https://www.camsoda.com').replace(/\/+$/, ''),
    userAgent: env.CAMSODA_USER_AGENT || DEFAULT_USER_AGENT,
    cookie: env.CAMSODA_COOKIE || '',
    catalogCacheTtlMs: Number.isFinite(catalogCacheTtlMs) ? catalogCacheTtlMs : 45000,
    streamCacheTtlMs: Number.isFinite(streamCacheTtlMs) ? streamCacheTtlMs : 15000,
    enableHlsProxy: env.ENABLE_HLS_PROXY !== 'false',
    proxySigningSecret:
      env.PROXY_SIGNING_SECRET || crypto.randomBytes(32).toString('hex'),
  };
}

export function normalizeUserConfig(raw = {}, { enableHlsProxy = true } = {}) {
  const categories = Array.isArray(raw.categories)
    ? raw.categories.filter((key) => typeof key === 'string' && key in CATEGORIES)
    : [...DEFAULT_USER_CONFIG.categories];

  let streamMode = VALID_STREAM_MODES.has(raw.streamMode)
    ? raw.streamMode
    : DEFAULT_USER_CONFIG.streamMode;
  if (!enableHlsProxy && streamMode !== 'direct') {
    streamMode = 'direct';
  }

  const parsedMinViewers = Number.parseInt(String(raw.minViewers ?? 0), 10);
  const minViewers =
    Number.isFinite(parsedMinViewers) && parsedMinViewers > 0
      ? Math.min(parsedMinViewers, 100000)
      : 0;

  return {
    categories: categories.length > 0 ? [...new Set(categories)] : ['female'],
    streamMode,
    includeLowLatency:
      typeof raw.includeLowLatency === 'boolean'
        ? raw.includeLowLatency
        : DEFAULT_USER_CONFIG.includeLowLatency,
    minViewers,
    hidePrivate:
      typeof raw.hidePrivate === 'boolean'
        ? raw.hidePrivate
        : DEFAULT_USER_CONFIG.hidePrivate,
  };
}

export function encodeUserConfig(config) {
  const normalized = normalizeUserConfig(config);
  return Buffer.from(JSON.stringify(normalized), 'utf8').toString('base64url');
}

export function decodeUserConfig(encoded, options = {}) {
  if (!encoded || typeof encoded !== 'string') {
    return normalizeUserConfig({}, options);
  }
  try {
    const json = Buffer.from(encoded, 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return normalizeUserConfig({}, options);
    }
    return normalizeUserConfig(parsed, options);
  } catch {
    return normalizeUserConfig({}, options);
  }
}

export function getCategoryByCatalogId(catalogId) {
  return Object.values(CATEGORIES).find((cat) => cat.id === catalogId) || null;
}
