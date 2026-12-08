// Pure-JS Zero-Dependency ZIP (Store) + CosyVoice / F5-TTS / Fish-Speech Manifest Exporter
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

export function buildZipBlob(entries) {
  const enc = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const data = entry.data instanceof Uint8Array ? entry.data : enc.encode(String(entry.data));
    const crc = crc32(data);
    const size = data.length;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true);      // Store (no compression; opus/wav already binary)
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    localParts.push(local, data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length + size;
  }

  let centralSize = 0;
  for (const c of centralParts) centralSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
}

export function buildTtsManifests(items, extMap = null) {
  const universal = items.map((it) => {
    const ext = extMap?.get(it.id) || 'webm';
    return {
      clip_id: it.clip_id || `clip_${it.code}`,
      id: it.id,
      code: it.code,
      title: it.title,
      audio_file: `audio/${it.code}.${ext}`,
      audio_url: it.audio_url,
      sh: it.sh || null,
      prompt_text: it.prompt_text,
      f0: it.f0,
      dyn: it.dyn,
      cr: it.cr,
      mos: it.mos ?? it.dnsmos,
      duration_ms: it.duration_ms,
      voice_name: it.voiceName,
      source_entity: it.sourceEntity
    };
  });

  const cosyvoice = universal.map((u) => ({
    clip_id: u.clip_id,
    prompt_wav: u.audio_file,
    audio_url: u.audio_url,
    prompt_text: u.prompt_text,
    f0_hz: u.f0,
    clone_score: u.cr,
    dnsmos: u.mos
  }));

  const f5tts = universal.map((u) => ({
    clip_id: u.clip_id,
    ref_audio: u.audio_file,
    ref_text: u.prompt_text,
    f0_hz: u.f0,
    clone_score: u.cr
  }));

  const fishSpeech = universal.map((u) => ({
    clip_id: u.clip_id,
    reference_audio: u.audio_file,
    reference_text: u.prompt_text,
    f0_hz: u.f0,
    clone_score: u.cr
  }));

  return { universal, cosyvoice, f5tts, fishSpeech };
}

export async function buildTtsZipPack(items, audioEngine) {
  const entries = [];
  const extMap = new Map();

  for (const item of items) {
    const rawBlob = await audioEngine.getRawOrExportBlob(item);
    const ext = rawBlob.type.includes('webm') ? 'webm' : 'wav';
    extMap.set(item.id, ext);
    const ab = await rawBlob.arrayBuffer();
    entries.push({ name: `audio/${item.code}.${ext}`, data: new Uint8Array(ab) });
  }

  const manifests = buildTtsManifests(items, extMap);
  entries.push({ name: 'manifest.json', data: JSON.stringify(manifests.universal, null, 2) });
  entries.push({ name: 'cosyvoice_manifest.json', data: JSON.stringify(manifests.cosyvoice, null, 2) });
  entries.push({ name: 'f5_tts_manifest.json', data: JSON.stringify(manifests.f5tts, null, 2) });
  entries.push({ name: 'fish_speech_manifest.json', data: JSON.stringify(manifests.fishSpeech, null, 2) });

  return buildZipBlob(entries);
}
