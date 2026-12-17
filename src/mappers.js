const GENDER_LABELS = Object.freeze({
  f: 'Female',
  m: 'Male',
  c: 'Couple',
  t: 'Trans',
});

function formatViewerCount(count) {
  const n = Number(count);
  if (!Number.isFinite(n) || n <= 0) return '';
  return n.toLocaleString('en-US');
}

function buildDescription(room) {
  const parts = [];
  const viewers = formatViewerCount(room.connectionCount);
  const statusLabel = room.status === 'online' ? 'LIVE' : room.status.toUpperCase();

  const headerBits = [`● ${statusLabel}`];
  if (viewers) headerBits.push(`${viewers} viewers`);
  if (room.isHd) headerBits.push('HD');
  parts.push(headerBits.join(' · '));

  if (room.subjectText) {
    parts.push(room.subjectText);
  }

  if (Array.isArray(room.tags) && room.tags.length > 0) {
    parts.push(`Tags: ${room.tags.slice(0, 8).map((t) => `#${t}`).join(' ')}`);
  }

  return parts.join('\n');
}

function buildGenres(room) {
  const genres = [];
  if (room.gender && GENDER_LABELS[room.gender]) {
    genres.push(GENDER_LABELS[room.gender]);
  }
  if (room.isHd) genres.push('HD');
  if (room.isNew) genres.push('New');
  if (Array.isArray(room.tags)) {
    for (const tag of room.tags) {
      if (genres.length >= 5) break;
      const formatted = tag.replace(/[-_]+/g, ' ').trim();
      if (formatted && !genres.includes(formatted)) {
        genres.push(formatted);
      }
    }
  }
  return genres;
}

export function mapRoomToMetaPreview(room) {
  const viewers = formatViewerCount(room.connectionCount);
  return {
    id: `camsoda:${room.username}`,
    type: 'tv',
    name: room.displayName || room.username,
    poster: room.thumbUrl || room.offlinePictureUrl || undefined,
    posterShape: 'landscape',
    background: room.offlinePictureUrl || room.thumbUrl || undefined,
    description: buildDescription(room),
    releaseInfo: viewers ? `${viewers} watching` : 'LIVE',
    genres: buildGenres(room),
  };
}

export function mapRoomToMeta(room, { camsodaBaseUrl = 'https://www.camsoda.com' } = {}) {
  const preview = mapRoomToMetaPreview(room);
  return {
    ...preview,
    website: `${camsodaBaseUrl}/${encodeURIComponent(room.username)}`,
  };
}

export function buildStreams(
  streamInfo,
  { userConfig, envConfig, publicBaseUrl = '', hlsProxy = null } = {}
) {
  if (!streamInfo || !streamInfo.isOnline || !streamInfo.streamName) {
    return [];
  }

  const servers = streamInfo.edgeServers.slice(0, 2);
  const streams = [];

  const proxyHeaders = {
    request: {
      'User-Agent': envConfig.userAgent,
      Referer: `${envConfig.camsodaBaseUrl}/`,
      Origin: envConfig.camsodaBaseUrl,
    },
  };

  const wantDirect = userConfig.streamMode === 'direct' || userConfig.streamMode === 'both';
  const wantProxy =
    envConfig.enableHlsProxy &&
    Boolean(hlsProxy) &&
    Boolean(publicBaseUrl) &&
    (userConfig.streamMode === 'proxy' || userConfig.streamMode === 'both');

  const variants = [];
  if (userConfig.includeLowLatency) {
    variants.push({
      file: 'index.ll.m3u8',
      label: 'LL-HLS',
      detail: 'Low-Latency HLS',
    });
  }
  variants.push({
    file: 'index.m3u8',
    label: 'HLS',
    detail: 'Standard HLS (Compatible)',
  });

  servers.forEach((server, idx) => {
    const serverLabel = servers.length > 1 ? `Edge ${idx + 1}` : 'Primary';
    const cleanServer = server.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    const tokenQuery = streamInfo.token
      ? `?token=${encodeURIComponent(streamInfo.token)}`
      : '';

    for (const variant of variants) {
      const directUrl = `https://${cleanServer}/${streamInfo.streamName}_v1/${variant.file}${tokenQuery}`;

      if (wantDirect) {
        streams.push({
          name: `CamSoda\n${variant.label} Direct`,
          description: `${streamInfo.room?.displayName || streamInfo.username} · ${variant.detail} · ${serverLabel}`,
          url: directUrl,
          behaviorHints: {
            notWebReady: true,
            bingeGroup: `camsoda-${streamInfo.username}`,
            proxyHeaders,
          },
        });
      }

      if (wantProxy) {
        const proxiedUrl = hlsProxy.createPlaylistUrl(publicBaseUrl, directUrl);
        streams.push({
          name: `CamSoda\n${variant.label} Proxy`,
          description: `${streamInfo.room?.displayName || streamInfo.username} · ${variant.detail} (Smart TV / Web Ready) · ${serverLabel}`,
          url: proxiedUrl,
          behaviorHints: {
            notWebReady: false,
            bingeGroup: `camsoda-${streamInfo.username}`,
          },
        });
      }
    }
  });

  return streams;
}
