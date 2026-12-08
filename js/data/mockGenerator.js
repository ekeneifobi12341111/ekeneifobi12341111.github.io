import { TOPIC_CLUSTERS, SOURCE_ENTITIES, VOICE_CLUSTERS, PLATFORMS, LICENSE_TIERS, SUFFIXES } from './clusters.js';

export const TOTAL_ITEMS = 10000;
export const K_NEIGHBORS = 16;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildFeatureColumns(items) {
  const n = items.length;
  const f0  = new Float32Array(n);
  const dyn = new Float32Array(n);
  const cr  = new Float32Array(n);
  const mos = new Float32Array(n);
  const x   = new Float32Array(n);
  const y   = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const it = items[i];
    f0[i]  = it.f0;
    dyn[i] = it.dyn;
    cr[i]  = it.cr;
    mos[i] = it.mos;
    x[i]   = Math.max(0.01, Math.min(0.99, (it.f0 - 70) / (340 - 70)));
    y[i]   = Math.max(0.01, Math.min(0.99, it.dyn / 100));
  }
  return { f0, dyn, cr, mos, x, y };
}

export function generateMockDataset(count = TOTAL_ITEMS) {
  const rand = mulberry32(20261208);
  const items = new Array(count);
  const topicBuckets = Array.from({ length: TOPIC_CLUSTERS.length }, () => []);
  const voiceBuckets = Array.from({ length: VOICE_CLUSTERS.length }, () => []);
  const sourceBuckets = Array.from({ length: SOURCE_ENTITIES.length }, () => []);

  for (let i = 0; i < count; i++) {
    const tc = TOPIC_CLUSTERS[Math.floor(rand() * TOPIC_CLUSTERS.length)];
    const vc = VOICE_CLUSTERS[Math.floor(rand() * VOICE_CLUSTERS.length)];
    const srcEntity = SOURCE_ENTITIES[tc.sources[Math.floor(rand() * tc.sources.length)]];
    const tpl = tc.templates[Math.floor(rand() * tc.templates.length)];
    const sfx = SUFFIXES[Math.floor(rand() * SUFFIXES.length)];
    const prompt_text = tc.prompts[Math.floor(rand() * tc.prompts.length)];
    const year = 2021 + Math.floor(rand() * 6);
    const platform = PLATFORMS[Math.floor(rand() * PLATFORMS.length)];
    const licenseIdx = rand() < 0.42 ? Math.floor(rand() * 3) : (3 + Math.floor(rand() * 2));
    const duration_ms = Math.floor(2200 + rand() * 8800);
    const dnsmos = +(3.45 + rand() * 1.02).toFixed(2);
    const idStr = String(i + 1).padStart(4, '0');

    // Acoustic features for TypedArray O(1) filtering & Canvas 2D Voice Atlas
    const f0 = Math.round(Math.max(75, Math.min(335, vc.pitch * (0.86 + rand() * 0.28))));
    const dyn = Math.round(12 + rand() * 84);
    const durBonus = (duration_ms >= 3200 && duration_ms <= 7800) ? 10 : 0;
    const cr = Math.min(99, Math.max(42, Math.round((dnsmos - 3.3) * 58 + durBonus + (dyn > 30 ? 8 : 0) + rand() * 12)));

    // Deterministic shard byte-range descriptor: [shardIdx, offset, length] (~40KB slice)
    const shardIdx = Math.floor(i / 250);
    const shardLen = 32768 + Math.floor(rand() * 16384);
    const shardOff = (i % 250) * 49152;

    items[i] = {
      id: i,
      clip_id: `clip_${idStr}`,
      code: idStr,
      title: tpl,
      suffix: sfx,
      duration_ms,
      duration_str: `${(duration_ms / 1000).toFixed(1)}s`,
      dnsmos,
      mos: dnsmos,
      f0,
      dyn,
      cr,
      sh: [shardIdx, shardOff, shardLen],
      prompt_text,
      tags: [tc.tag, vc.name, tc.emotion],
      topicClusterId: tc.id,
      topicName: tc.name,
      voiceClusterId: vc.id,
      voiceName: vc.name,
      sourceEntityId: srcEntity.id,
      sourceEntity: srcEntity.name,
      sourceCategory: srcEntity.category,
      ipMode: srcEntity.ipMode,
      isUnboundTrial: srcEntity.unbound,
      emotion: tc.emotion,
      year,
      platform,
      license_tier: LICENSE_TIERS[licenseIdx],
      isCC: licenseIdx < 3,
      bars: Array.from({ length: 12 }, () => 18 + Math.floor(rand() * 78)),
      audio_url: `./data/audio/${idStr}.webm`,
      searchBlob: `${idStr} ${tpl} ${sfx} ${prompt_text} ${tc.name} ${vc.name} ${srcEntity.name} ${srcEntity.category} ${srcEntity.ipMode} ${tc.tag} ${tc.emotion} ${platform} ${year}`.toLowerCase()
    };

    topicBuckets[tc.id].push(i);
    voiceBuckets[vc.id].push(i);
    sourceBuckets[srcEntity.id].push(i);
  }

  const topicNeighbors = new Uint16Array(count * K_NEIGHBORS);
  const voiceNeighbors = new Uint16Array(count * K_NEIGHBORS);
  const sourceNeighbors = new Uint16Array(count * K_NEIGHBORS);

  const fill = (bucket, target, i, mult, stride) => {
    const len = bucket.length;
    const start = (i * mult + 13) % len;
    const base = i * K_NEIGHBORS;
    let added = 0;
    for (let step = 0; added < K_NEIGHBORS && step < len; step++) {
      const cand = bucket[(start + step * stride) % len];
      if (cand !== i) target[base + added++] = cand;
    }
  };

  for (let i = 0; i < count; i++) {
    fill(topicBuckets[items[i].topicClusterId], topicNeighbors, i, 7, 3);
    fill(voiceBuckets[items[i].voiceClusterId], voiceNeighbors, i, 11, 5);
    fill(sourceBuckets[items[i].sourceEntityId], sourceNeighbors, i, 13, 7);
  }

  return {
    items,
    columns: buildFeatureColumns(items),
    topicNeighbors,
    voiceNeighbors,
    sourceNeighbors,
    kNeighbors: K_NEIGHBORS,
    mode: 'mock'
  };
}
