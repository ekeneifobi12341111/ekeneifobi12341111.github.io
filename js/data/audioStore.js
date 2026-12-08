import { generateMockDataset, K_NEIGHBORS } from './mockGenerator.js';

let wasmOpusDecoder = null;
export function registerWasmOpusDecoder(fn) { wasmOpusDecoder = fn; }
export function getWasmOpusDecoder() { return wasmOpusDecoder; }

function hydrateRecord(rec) {
  const idStr = String(rec.id + 1).padStart(4, '0');
  const isCC = rec.license_tier === 'CC0' || rec.license_tier === 'CC-BY' || rec.license_tier === 'CC-BY-SA';
  const isUnboundTrial = rec.ip_binding !== 'creator_ip' && rec.ip_binding !== 'team_reserved';
  return {
    ...rec,
    code: idStr,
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
    bars: Array.from({ length: 12 }, (_, idx) => 22 + ((rec.id * 17 + idx * 31) % 70)),
    searchBlob: `${idStr} ${rec.title} ${rec.prompt_text} ${rec.source_entity || ''} ${rec.source_category || ''} ${(rec.tags || []).join(' ')} ${rec.platform} ${rec.year}`.toLowerCase()
  };
}

/**
 * Load real catalog.json + Uint16Array neighbor tables when window.__DIA_DATA_BASE__ is configured;
 * otherwise immediately return deterministic 10,000-item mock dataset.
 */
export async function loadAudioDataset(dataBaseUrl = window.__DIA_DATA_BASE__ || '') {
  if (!dataBaseUrl) return generateMockDataset();
  try {
    const base = dataBaseUrl.replace(/\/$/, '');
    const [catRes, topRes, voiRes, srcRes] = await Promise.all([
      fetch(`${base}/catalog.json`),
      fetch(`${base}/topic_neighbors.bin`),
      fetch(`${base}/voice_neighbors.bin`),
      fetch(`${base}/source_neighbors.bin`).catch(() => null)
    ]);
    if (!catRes.ok || !topRes.ok || !voiRes.ok) throw new Error('Catalog HTTP error');
    const [raw, topBuf, voiBuf, srcBuf] = await Promise.all([
      catRes.json(), topRes.arrayBuffer(), voiRes.arrayBuffer(),
      srcRes && srcRes.ok ? srcRes.arrayBuffer() : Promise.resolve(null)
    ]);
    const topicNeighbors = new Uint16Array(topBuf);
    return {
      items: raw.map(hydrateRecord),
      topicNeighbors,
      voiceNeighbors: new Uint16Array(voiBuf),
      sourceNeighbors: srcBuf ? new Uint16Array(srcBuf) : topicNeighbors,
      kNeighbors: K_NEIGHBORS,
      mode: 'production'
    };
  } catch (err) {
    console.warn('[audioStore] Falling back to 10K mock dataset:', err);
    return generateMockDataset();
  }
}

export async function fetchAudioBytes(item) {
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
