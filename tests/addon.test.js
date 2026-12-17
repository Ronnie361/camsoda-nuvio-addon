import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

import {
  decodeUserConfig,
  encodeUserConfig,
  loadEnvConfig,
} from '../src/config.js';
import {
  CamSodaClient,
  UpstreamBlockedError,
  normalizeMediaUrl,
} from '../src/camsodaClient.js';
import { HlsProxy, isAllowedUpstreamUrl } from '../src/hlsProxy.js';
import { createApp } from '../src/server.js';

function jsonResponse(data, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json', ...headers }),
    async text() {
      return typeof data === 'string' ? data : JSON.stringify(data);
    },
    async arrayBuffer() {
      const str = typeof data === 'string' ? data : JSON.stringify(data);
      return Buffer.from(str, 'utf8');
    },
  };
}

const SAMPLE_CATALOG_RESPONSE = {
  perPageCount: 60,
  totalCount: 2,
  userList: [
    {
      id: 101,
      username: 'luna_live',
      displayName: 'Luna Live',
      subjectText: 'Chill evening stream & music',
      connectionCount: 420,
      status: 'online',
      gender: 'f',
      thumbUrl: '//media.livemediahost.com/thumbs/luna_live.jpg',
      offlinePictureUrl: '//media.livemediahost.com/offline/luna_live.jpg',
      hd: true,
      isNew: true,
      tags: ['latina', 'music', 'hd'],
    },
    {
      id: 102,
      username: 'private_room',
      displayName: 'Private Room',
      subjectText: 'Private show right now',
      connectionCount: 15,
      status: 'private',
      gender: 'f',
      thumbUrl: 'https://media.livemediahost.com/thumbs/private_room.jpg',
      hd: false,
      tags: ['blonde'],
    },
  ],
};

const SAMPLE_CHAT_RESPONSE = {
  user: {
    username: 'luna_live',
    displayName: 'Luna Live',
    subjectText: 'Chill evening stream & music',
    connectionCount: 420,
    status: 'online',
    gender: 'f',
    thumbUrl: '//media.livemediahost.com/thumbs/luna_live.jpg',
  },
  stream: {
    edge_servers: ['edge1.camsoda.com', 'edge2.camsoda.com'],
    stream_name: 'luna_live_1234',
    token: 'tok_abc123',
    private_servers: [],
  },
};

describe('Config & URL helpers', () => {
  it('round-trips encoded user config safely', () => {
    const encoded = encodeUserConfig({
      categories: ['female', 'couple', 'invalid_key'],
      streamMode: 'proxy',
      includeLowLatency: false,
      minViewers: 50,
      hidePrivate: false,
    });
    const decoded = decodeUserConfig(encoded, { enableHlsProxy: true });
    assert.deepEqual(decoded, {
      categories: ['female', 'couple'],
      streamMode: 'proxy',
      includeLowLatency: false,
      minViewers: 50,
      hidePrivate: false,
    });
  });

  it('forces direct mode when HLS proxy is disabled', () => {
    const encoded = encodeUserConfig({ streamMode: 'proxy' });
    const decoded = decodeUserConfig(encoded, { enableHlsProxy: false });
    assert.equal(decoded.streamMode, 'direct');
  });

  it('normalizes protocol-relative URLs', () => {
    assert.equal(
      normalizeMediaUrl('//media.livemediahost.com/a.jpg'),
      'https://media.livemediahost.com/a.jpg'
    );
  });
});

describe('CamSodaClient', () => {
  it('fetches catalog, builds regional URL, and caches results', async () => {
    let fetchCount = 0;
    const seenUrls = [];
    const fetchImpl = async (url) => {
      fetchCount += 1;
      seenUrls.push(url);
      return jsonResponse(SAMPLE_CATALOG_RESPONSE);
    };

    const envConfig = loadEnvConfig({ PORT: '7000', PROXY_SIGNING_SECRET: 'test-secret' });
    const client = new CamSodaClient(envConfig, { fetchImpl });

    const [first, second] = await Promise.all([
      client.fetchCatalog({ categoryKey: 'female', genre: 'North America', page: 1 }),
      client.fetchCatalog({ categoryKey: 'female', genre: 'North America', page: 1 }),
    ]);

    assert.equal(fetchCount, 1, 'should coalesce concurrent identical requests');
    assert.match(seenUrls[0], /\/api\/v1\/browse\/react\/girls\/region\/usa\?gender-hide=c%2Ct%2Cm&p=1$/);
    assert.equal(first.rooms.length, 2);
    assert.equal(second.rooms[0].thumbUrl, 'https://media.livemediahost.com/thumbs/luna_live.jpg');
  });

  it('falls back to /api/v1/video/vtoken when chat/react has no stream data', async () => {
    const requested = [];
    const fetchImpl = async (url) => {
      requested.push(url);
      if (url.includes('/api/v1/chat/react/')) {
        return jsonResponse({ status: 'error' }, { status: 404 });
      }
      if (url.includes('/api/v1/video/vtoken/')) {
        return jsonResponse({
          edge_servers: ['edge9.camsoda.com'],
          stream_name: 'fallback_stream',
          token: 'vtok_999',
          private_servers: [],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const envConfig = loadEnvConfig({ PROXY_SIGNING_SECRET: 'test-secret' });
    const client = new CamSodaClient(envConfig, { fetchImpl });
    const info = await client.fetchRoomStream('luna_live');

    assert.equal(requested.length, 2);
    assert.equal(info.isOnline, true);
    assert.equal(info.streamName, 'fallback_stream');
    assert.deepEqual(info.edgeServers, ['edge9.camsoda.com']);
  });

  it('marks private rooms as not online without bypassing private shows', async () => {
    const fetchImpl = async () =>
      jsonResponse({
        stream: {
          edge_servers: ['edge1.camsoda.com'],
          private_servers: ['private1.camsoda.com'],
          stream_name: 'secret_stream',
          token: 'tok',
        },
      });

    const envConfig = loadEnvConfig({ PROXY_SIGNING_SECRET: 'test-secret' });
    const client = new CamSodaClient(envConfig, { fetchImpl });
    const info = await client.fetchRoomStream('private_room');

    assert.equal(info.isPrivate, true);
    assert.equal(info.isOnline, false);
  });

  it('detects Cloudflare anti-bot challenges cleanly', async () => {
    const fetchImpl = async () =>
      jsonResponse('<html>Just a moment... challenges.cloudflare.com</html>', {
        status: 403,
        headers: { 'cf-mitigated': 'challenge' },
      });

    const envConfig = loadEnvConfig({ PROXY_SIGNING_SECRET: 'test-secret' });
    const client = new CamSodaClient(envConfig, { fetchImpl });

    await assert.rejects(
      () => client.fetchCatalog({ categoryKey: 'female', page: 1 }),
      (err) => err instanceof UpstreamBlockedError && err.status === 403
    );
  });
});

describe('HlsProxy security & playlist rewriting', () => {
  it('blocks localhost, private IPs, and non-HTTPS URLs', () => {
    assert.equal(isAllowedUpstreamUrl('http://edge1.camsoda.com/a.m3u8'), false);
    assert.equal(isAllowedUpstreamUrl('https://localhost/a.m3u8'), false);
    assert.equal(isAllowedUpstreamUrl('https://127.0.0.1/a.m3u8'), false);
    assert.equal(isAllowedUpstreamUrl('https://169.254.169.254/latest/meta-data'), false);
    assert.equal(isAllowedUpstreamUrl('https://192.168.1.1/stream.m3u8'), false);
    assert.equal(isAllowedUpstreamUrl('https://edge1.camsoda.com/stream_v1/index.m3u8'), true);
  });

  it('rewrites nested playlists, segments, EXT-X-MAP, and EXT-X-PART URIs with valid signatures', () => {
    const envConfig = loadEnvConfig({ PROXY_SIGNING_SECRET: 'fixed-secret-123' });
    const proxy = new HlsProxy(envConfig);
    const playlist = [
      '#EXTM3U',
      '#EXT-X-VERSION:7',
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXT-X-PART:DURATION=0.5,URI="part1.fmp4"',
      'chunk_001.m4s',
      'sub/variant.m3u8?token=abc',
    ].join('\n');

    const rewritten = proxy.rewritePlaylist(
      playlist,
      'https://edge1.camsoda.com/luna_v1/index.ll.m3u8?token=abc',
      'http://192.168.1.50:7000'
    );

    assert.match(rewritten, /#EXT-X-MAP:URI="http:\/\/192\.168\.1\.50:7000\/proxy\/seg\?/);
    assert.match(rewritten, /#EXT-X-PART:DURATION=0\.5,URI="http:\/\/192\.168\.1\.50:7000\/proxy\/seg\?/);
    assert.match(rewritten, /http:\/\/192\.168\.1\.50:7000\/proxy\/seg\?url=https%3A%2F%2Fedge1\.camsoda\.com%2Fluna_v1%2Fchunk_001\.m4s/);
    assert.match(rewritten, /http:\/\/192\.168\.1\.50:7000\/proxy\/hls\?url=https%3A%2F%2Fedge1\.camsoda\.com%2Fluna_v1%2Fsub%2Fvariant\.m3u8/);
  });
});

describe('Express Addon HTTP E2E', () => {
  let server;
  let baseUrl;

  before(async () => {
    const mockFetch = async (url) => {
      if (url.includes('/api/v1/browse/react')) {
        return jsonResponse(SAMPLE_CATALOG_RESPONSE);
      }
      if (url.includes('/api/v1/chat/react/luna_live')) {
        return jsonResponse(SAMPLE_CHAT_RESPONSE);
      }
      if (url.includes('/luna_live_1234_v1/index.ll.m3u8')) {
        return jsonResponse('#EXTM3U\n#EXTINF:2.0,\nseg01.ts\n', {
          headers: { 'content-type': 'application/vnd.apple.mpegurl' },
        });
      }
      if (url.includes('/luna_live_1234_v1/seg01.ts')) {
        return jsonResponse('FAKE_TS_BYTES', {
          headers: { 'content-type': 'video/mp2t' },
        });
      }
      return jsonResponse({ error: 'not found' }, { status: 404 });
    };

    const envConfig = loadEnvConfig({
      PORT: '0',
      ENABLE_HLS_PROXY: 'true',
      PROXY_SIGNING_SECRET: 'e2e-test-secret',
    });
    const client = new CamSodaClient(envConfig, { fetchImpl: mockFetch });
    const hlsProxy = new HlsProxy(envConfig, { fetchImpl: mockFetch });
    const app = createApp({ envConfig, client, hlsProxy });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('serves /health, /assets/logo.svg, and /configure', async () => {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('access-control-allow-origin'), '*');
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');

    const logoRes = await fetch(`${baseUrl}/assets/logo.svg`);
    assert.equal(logoRes.status, 200);
    assert.match(logoRes.headers.get('content-type'), /image\/svg\+xml/);

    const cfgRes = await fetch(`${baseUrl}/configure`);
    assert.equal(cfgRes.status, 200);
    const html = await cfgRes.text();
    assert.match(html, /CamSoda Live/);
    assert.match(html, /manifest\.json/);
  });

  it('serves Nuvio/Stremio-compliant manifest.json with adult hint and custom config', async () => {
    const res = await fetch(`${baseUrl}/manifest.json`);
    assert.equal(res.status, 200);
    const manifest = await res.json();
    assert.equal(manifest.id, 'community.nuvio.camsoda');
    assert.deepEqual(manifest.types, ['tv']);
    assert.deepEqual(manifest.idPrefixes, ['camsoda:']);
    assert.equal(manifest.behaviorHints.adult, true);
    assert.equal(manifest.catalogs.length, 4);

    const encoded = encodeUserConfig({ categories: ['female'] });
    const customRes = await fetch(`${baseUrl}/${encoded}/manifest.json`);
    const customManifest = await customRes.json();
    assert.equal(customManifest.catalogs.length, 1);
    assert.equal(customManifest.catalogs[0].id, 'camsoda_female');
  });

  it('serves catalog with hidePrivate and minViewers filtering and search', async () => {
    const res = await fetch(`${baseUrl}/catalog/tv/camsoda_female.json`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.metas.length, 1, 'private room should be hidden by default');
    assert.equal(body.metas[0].id, 'camsoda:luna_live');
    assert.equal(body.metas[0].posterShape, 'landscape');

    const searchRes = await fetch(`${baseUrl}/catalog/tv/camsoda_female/search=luna.json`);
    const searchBody = await searchRes.json();
    assert.equal(searchBody.metas.length, 1);
    assert.equal(searchBody.metas[0].name, 'Luna Live');

    const highViewerCfg = encodeUserConfig({ categories: ['female'], minViewers: 500 });
    const filteredRes = await fetch(`${baseUrl}/${highViewerCfg}/catalog/tv/camsoda_female.json`);
    const filteredBody = await filteredRes.json();
    assert.equal(filteredBody.metas.length, 0);
  });

  it('serves meta and direct + proxied streams, and proxies signed HLS playlist & segment', async () => {
    const metaRes = await fetch(`${baseUrl}/meta/tv/camsoda%3Aluna_live.json`);
    assert.equal(metaRes.status, 200);
    const metaBody = await metaRes.json();
    assert.equal(metaBody.meta.id, 'camsoda:luna_live');
    assert.equal(metaBody.meta.website, 'https://www.camsoda.com/luna_live');

    const streamRes = await fetch(`${baseUrl}/stream/tv/camsoda%3Aluna_live.json`);
    assert.equal(streamRes.status, 200);
    const streamBody = await streamRes.json();
    assert.ok(streamBody.streams.length >= 4, 'should return direct and proxied LL-HLS + HLS streams');

    const directStream = streamBody.streams.find((s) => s.name.includes('Direct'));
    assert.ok(directStream);
    assert.equal(directStream.behaviorHints.notWebReady, true);
    assert.ok(directStream.behaviorHints.proxyHeaders.request['User-Agent']);
    assert.equal(directStream.behaviorHints.proxyHeaders.request.Referer, 'https://www.camsoda.com/');

    const proxiedStream = streamBody.streams.find((s) => s.name.includes('Proxy'));
    assert.ok(proxiedStream);
    assert.equal(proxiedStream.behaviorHints.notWebReady, false);

    // Fetch the signed proxied HLS playlist
    const playlistRes = await fetch(proxiedStream.url);
    assert.equal(playlistRes.status, 200);
    const playlistText = await playlistRes.text();
    assert.match(playlistText, /#EXTM3U/);
    const segLine = playlistText
      .split('\n')
      .find((line) => line.startsWith(`${baseUrl}/proxy/seg?`));
    assert.ok(segLine, 'playlist should rewrite segment URL to signed /proxy/seg');

    // Fetch the signed proxied segment
    const segRes = await fetch(segLine);
    assert.equal(segRes.status, 200);
    assert.equal(await segRes.text(), 'FAKE_TS_BYTES');

    // Tampered signature must be rejected with 403
    const badRes = await fetch(`${baseUrl}/proxy/hls?url=https%3A%2F%2Fedge1.camsoda.com%2Fx.m3u8&exp=9999999999&sig=bad`);
    assert.equal(badRes.status, 403);
  });
});
