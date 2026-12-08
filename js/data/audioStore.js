import { generateMockDataset, buildFeatureColumns, K_NEIGHBORS } from './mockGenerator.js';

let wasmOpusDecoder = null;
export function registerWasmOpusDecoder(fn) { wasmOpusDecoder = fn; }
export function getWasmOpusDecoder() { return wasmOpusDecoder; }

function getAudioBase() {
  return (window.__DIA_AUDIO_BASE__ || window.__DIA_DATA_BASE__ || '').replace(/\/$/, '');
}

function hydrateRecord(rec) {
  const idStr = String(rec.id + 1).padStart(4, '0');
  const isCC = rec.license_tier === 'CC0' || rec.license_tier === 'CC-BY' || rec.license_tier === 'CC-BY-SA';
  const isUnboundTrial = rec.ip_binding !== 'creator_ip' && rec.ip_binding !== 'team_reserved';
  const mos = Number(rec.mos ?? rec.dnsmos ?? 4.0);
  const f0 = Number(rec.f0 ?? (120 + ((rec.id * 37) % 180)));
  const dyn = Number(rec.dyn ?? (20 + ((rec.id * 29) % 75)));
  const cr = Number(rec.cr ?? Math.min(99, Math.round((mos - 3.2) * 65 + 35)));
  return {
    ...rec,
    clip_id: rec.clip_id || `clip_${idStr}`,
    code: idStr,
    suffix: rec.suffix || '',
    mos,
    dnsmos: mos,
    f0,
    dyn,
    cr,
    sh: Array.isArray(rec.sh) && rec.sh.length === 3 ? rec.sh : null,
    duration_str: `${(rec.duration_ms / 1000).toFixed(1)}s`,
    emotion: rec.emotion || rec.tags?.[2] || '中性',
    topicName: rec.topic_name || rec.tags?.[0] || '综合',
    voiceName: rec.voice_name || rec.tags?.[1] || '标准声线',
    voiceClusterId: rec.voice_cluster_id ?? (rec.id % 16),
    sourceCategory: rec.source_category || '影视剧',
    sourceEntity: rec.source_entity || rec.platform || '公域',
    ipMode: isUnboundTrial ? '试水公域' : '博主声源',
    isUnboundTrial,
    isCC,
    bars: Array.isArray(rec.bars) ? rec.bars : Array.from({ length: 12 }, (_, idx) => 22 + ((rec.id * 17 + idx * 31) % 70)),
    searchBlob: `${idStr} ${rec.title} ${rec.suffix || ''} ${rec.prompt_text} ${rec.source_entity || ''} ${rec.source_category || ''} ${(rec.tags || []).join(' ')} ${rec.platform} ${rec.year}`.toLowerCase()
  };
}

async function fetchU16WithFallback(primaryUrl, fallbackUrl) {
  const r1 = await fetch(primaryUrl).catch(() => null);
  if (r1 && r1.ok) return new Uint16Array(await r1.arrayBuffer());
  if (!fallbackUrl) return null;
  const r2 = await fetch(fallbackUrl).catch(() => null);
  if (r2 && r2.ok) return new Uint16Array(await r2.arrayBuffer());
  return null;
}

/**
 * Load real catalog.json + O(1) Uint16Array atlas tables (atlas/voice_top16.u16 etc.)
 * when window.__DIA_DATA_BASE__ is configured; otherwise return 10K mock dataset.
 */
export async function loadAudioDataset(dataBaseUrl = window.__DIA_DATA_BASE__ || '') {
  if (!dataBaseUrl) return generateMockDataset();
  try {
    const base = dataBaseUrl.replace(/\/$/, '');
    const [catRes, voiTbl, topTbl, srcTbl] = await Promise.all([
      fetch(`${base}/catalog.json`),
      fetchU16WithFallback(`${base}/atlas/voice_top16.u16`, `${base}/voice_neighbors.bin`),
      fetchU16WithFallback(`${base}/atlas/topic_top16.u16`, `${base}/topic_neighbors.bin`),
      fetchU16WithFallback(`${base}/atlas/source_top16.u16`, `${base}/source_neighbors.bin`)
    ]);
    if (!catRes.ok || !voiTbl) throw new Error('Catalog or voice_top16.u16 HTTP error');
    const raw = await catRes.json();
    const items = raw.map(hydrateRecord);
    return {
      items,
      columns: buildFeatureColumns(items),
      voiceNeighbors: voiTbl,
      topicNeighbors: topTbl || voiTbl,
      sourceNeighbors: srcTbl || topTbl || voiTbl,
      kNeighbors: K_NEIGHBORS,
      mode: 'production'
    };
  } catch (err) {
    console.warn('[audioStore] Falling back to 10K mock dataset:', err);
    return generateMockDataset();
  }
}

/**
 * Byte-level HTTP Range fetch:
 * 1) Preferred: item.sh = [shardIdx, offset, length] -> /shards/voice_cluster_XXX.bin (~40KB)
 * 2) Legacy: item.pack_range = { pack_url, byte_start, byte_end }
 * 3) Fallback: direct item.audio_url
 */
export async function fetchAudioBytes(item) {
  if (Array.isArray(item.sh) && item.sh.length === 3) {
    const [shardIdx, offset, length] = item.sh;
    const shard = String(shardIdx).padStart(3, '0');
    const base = getAudioBase();
    const url = base ? `${base}/shards/voice_cluster_${shard}.bin` : `./shards/voice_cluster_${shard}.bin`;
    const res = await fetch(url, {
      headers: { Range: `bytes=${offset}-${offset + length - 1}` }
    });
    if (!res.ok && res.status !== 206) throw new Error(`Shard Range HTTP ${res.status}`);
    return res.arrayBuffer();
  }
  if (item.pack_range) {
    const { pack_url, byte_start, byte_end } = item.pack_range;
    const res = await fetch(pack_url, { headers: { Range: `bytes=${byte_start}-${byte_end}` } });
    if (!res.ok && res.status !== 206) throw new Error(`Range HTTP ${res.status}`);
    return res.arrayBuffer();
  }
  const res = await fetch(item.audio_url);
  if (!res.ok) throw new Error(`Audio HTTP ${res.status}`);
  return res.arrayBuffer();
}
