import { CATEGORIES, REGION_GENRES, TAG_GENRES } from './config.js';

export const ADDON_ID = 'community.nuvio.camsoda';
export const ADDON_VERSION = '1.0.0';

export function buildManifest(userConfig, { publicBaseUrl = '' } = {}) {
  const catalogs = userConfig.categories
    .map((key) => CATEGORIES[key])
    .filter(Boolean)
    .map((category) => {
      const genres = category.supportsRegions
        ? [...Object.keys(REGION_GENRES), ...TAG_GENRES]
        : [...TAG_GENRES];

      return {
        type: 'tv',
        id: category.id,
        name: category.name,
        extra: [
          {
            name: 'genre',
            options: genres,
            isRequired: false,
          },
          {
            name: 'search',
            isRequired: false,
          },
          {
            name: 'skip',
            isRequired: false,
          },
        ],
      };
    });

  const manifest = {
    id: ADDON_ID,
    version: ADDON_VERSION,
    name: 'CamSoda Live',
    description:
      'Browse and watch live public CamSoda webcams directly in Nuvio and Stremio. Supports category catalogs, regional & tag filters, search, and direct or proxied HLS playback.',
    types: ['tv'],
    idPrefixes: ['camsoda:'],
    resources: [
      'catalog',
      {
        name: 'meta',
        types: ['tv'],
        idPrefixes: ['camsoda:'],
      },
      {
        name: 'stream',
        types: ['tv'],
        idPrefixes: ['camsoda:'],
      },
    ],
    catalogs,
    behaviorHints: {
      adult: true,
      configurable: true,
      configurationRequired: false,
    },
  };

  if (publicBaseUrl) {
    manifest.logo = `${publicBaseUrl}/assets/logo.svg`;
  }

  return manifest;
}
