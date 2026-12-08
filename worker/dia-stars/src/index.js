import { DurableObject } from 'cloudflare:workers';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Last-Event-ID',
};

const MAX_LOG = 5000;

export class StarHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS user_stars (
        user_id TEXT NOT NULL,
        audio_id INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, audio_id)
      );
      CREATE TABLE IF NOT EXISTS star_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        audio_id INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        starred INTEGER NOT NULL,
        star_count INTEGER NOT NULL,
        ts INTEGER NOT NULL
      );
    `);
    this.sseWriters = new Set();
  }

  _getSeq() {
    const row = this.sql.exec('SELECT COALESCE(MAX(seq), 0) AS s FROM star_events').one();
    return Number(row?.s || 0);
  }

  _getCounts() {
    const rows = this.sql.exec(
      'SELECT audio_id, COUNT(*) AS cnt FROM user_stars GROUP BY audio_id'
    ).toArray();
    const map = {};
    for (const r of rows) map[String(r.audio_id)] = Number(r.cnt);
    return map;
  }

  _getTop(limit = 200) {
    const rows = this.sql.exec(
      'SELECT audio_id, COUNT(*) AS star_count, MAX(updated_at) AS last_starred_at FROM user_stars GROUP BY audio_id ORDER BY star_count DESC, last_starred_at DESC LIMIT ?',
      limit
    ).toArray();
    return rows.map((r) => ({
      audio_id: Number(r.audio_id),
      star_count: Number(r.star_count),
      last_starred_at: Number(r.last_starred_at),
    }));
  }

  async _broadcast(ev) {
    const chunk = new TextEncoder().encode(`id: ${ev.seq}\ndata: ${JSON.stringify(ev)}\n\n`);
    for (const writer of Array.from(this.sseWriters)) {
      try {
        await writer.write(chunk);
      } catch {
        this.sseWriters.delete(writer);
      }
    }
  }

  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/api/stars/snapshot') {
      const uid = (url.searchParams.get('user_id') || 'anon').slice(0, 64);
      const mine = this.sql
        .exec('SELECT audio_id FROM user_stars WHERE user_id = ?', uid)
        .toArray()
        .map((r) => Number(r.audio_id));
      return Response.json(
        { seq: this._getSeq(), my_starred_ids: mine, star_counts: this._getCounts() },
        { headers: CORS_HEADERS }
      );
    }

    if (request.method === 'GET' && url.pathname === '/api/stars/top') {
      const limit = Math.max(1, Math.min(1000, Number(url.searchParams.get('limit') || 200)));
      const top = this._getTop(limit);
      const totalUsers = Number(
        this.sql.exec('SELECT COUNT(DISTINCT user_id) AS u FROM user_stars').one()?.u || 0
      );
      const totalStars = Number(
        this.sql.exec('SELECT COUNT(*) AS c FROM user_stars').one()?.c || 0
      );
      return Response.json(
        { total_users: totalUsers, total_stars: totalStars, items: top },
        { headers: CORS_HEADERS }
      );
    }

    if (request.method === 'GET' && url.pathname === '/api/stars/delta') {
      const since = Number(url.searchParams.get('since_seq') || 0);
      const curSeq = this._getSeq();
      const minSeq = Number(
        this.sql.exec('SELECT COALESCE(MIN(seq), 0) AS m FROM star_events').one()?.m || 0
      );
      if (!Number.isFinite(since) || since < 0 || since > curSeq || (minSeq > 1 && since < minSeq - 1)) {
        return Response.json({ error: 'cursor_expired_use_snapshot' }, { status: 410, headers: CORS_HEADERS });
      }
      const events = this.sql
        .exec('SELECT seq, audio_id, user_id, starred, star_count FROM star_events WHERE seq > ? ORDER BY seq ASC', since)
        .toArray()
        .map((r) => ({
          seq: Number(r.seq),
          audio_id: Number(r.audio_id),
          user_id: String(r.user_id),
          starred: Boolean(r.starred),
          star_count: Number(r.star_count),
        }));
      return Response.json({ seq: curSeq, events }, { headers: CORS_HEADERS });
    }

    if (request.method === 'GET' && url.pathname === '/api/stars/stream') {
      const { readable, writable } = new TransformStream();
      const writer = writable.getWriter();
      this.sseWriters.add(writer);
      const enc = new TextEncoder();
      writer.write(enc.encode(': connected\n\n')).catch(() => this.sseWriters.delete(writer));
      return new Response(readable, {
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
        },
      });
    }

    if (request.method === 'POST' && url.pathname === '/api/stars/mutate') {
      let body;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: 'invalid_json' }, { status: 400, headers: CORS_HEADERS });
      }
      const userId = typeof body.user_id === 'string' && body.user_id.trim() ? body.user_id.trim().slice(0, 64) : 'anon';
      const audioId = Number(body.audio_id);
      const starred = Boolean(body.starred);
      if (!Number.isInteger(audioId) || audioId < 0 || audioId > 65535) {
        return Response.json({ error: 'invalid_audio_id' }, { status: 400, headers: CORS_HEADERS });
      }
      const now = Date.now();
      if (starred) {
        this.sql.exec(
          'INSERT OR REPLACE INTO user_stars (user_id, audio_id, updated_at) VALUES (?, ?, ?)',
          userId,
          audioId,
          now
        );
      } else {
        this.sql.exec('DELETE FROM user_stars WHERE user_id = ? AND audio_id = ?', userId, audioId);
      }
      const cnt = Number(
        this.sql.exec('SELECT COUNT(*) AS c FROM user_stars WHERE audio_id = ?', audioId).one()?.c || 0
      );
      this.sql.exec(
        'INSERT INTO star_events (audio_id, user_id, starred, star_count, ts) VALUES (?, ?, ?, ?, ?)',
        audioId,
        userId,
        starred ? 1 : 0,
        cnt,
        now
      );
      const seq = this._getSeq();
      if (seq > MAX_LOG) {
        this.sql.exec('DELETE FROM star_events WHERE seq <= ?', seq - MAX_LOG);
      }
      const ev = { seq, audio_id: audioId, user_id: userId, starred, star_count: cnt };
      this.ctx.waitUntil(this._broadcast(ev));
      return Response.json(ev, { headers: CORS_HEADERS });
    }

    return Response.json({ error: 'not_found' }, { status: 404, headers: CORS_HEADERS });
  }
}

const BOARD_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>DIA Audio — 全员点星排行榜</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; max-width: 980px; margin: 24px auto; padding: 0 16px; background: #0f1115; color: #e6e8ec; }
  h1 { font-size: 22px; margin: 0 0 8px; }
  .meta { color: #9aa3b2; font-size: 14px; margin-bottom: 16px; display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
  button { background: #2563eb; color: #fff; border: 0; border-radius: 6px; padding: 6px 12px; cursor: pointer; font-size: 13px; }
  button.sec { background: #262b36; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { padding: 10px 8px; border-bottom: 1px solid #222733; text-align: left; }
  th { color: #9aa3b2; font-weight: 500; }
  .star { color: #fbbf24; font-weight: 700; }
  .tag { display: inline-block; padding: 2px 6px; border-radius: 4px; background: #1e2430; color: #93c5fd; font-size: 12px; margin-right: 4px; }
  .empty { padding: 40px; text-align: center; color: #9aa3b2; }
</style>
</head>
<body>
  <h1>★ DIA Audio 全员点星排行榜</h1>
  <div class="meta">
    <span id="summary">加载中...</span>
    <button onclick="load()">刷新</button>
    <button class="sec" onclick="exportJson()">导出 Top JSON (给 TTS)</button>
    <a href="https://ekeneifobi12341111.github.io/" style="color:#60a5fa;text-decoration:none;">← 返回试听站</a>
  </div>
  <audio id="player" controls style="width:100%;margin-bottom:14px;display:none;"></audio>
  <table>
    <thead><tr><th>#</th><th>★ 票数</th><th>试听</th><th>声线/作者</th><th>标题</th><th>分类/指标</th><th>clip_id</th></tr></thead>
    <tbody id="tbody"><tr><td colspan="7" class="empty">加载中...</td></tr></tbody>
  </table>
<script>
const CATALOG_URL = 'https://ekeneifobi12341111.github.io/data/catalog.json';
const AUDIO_BASE = 'https://pub-6ea301af721a49a696cb418234e8a9b1.r2.dev';
let catalogMap = new Map();
let latestRows = [];

async function playItem(it) {
  if (!it || !it.sh) return;
  const [shIdx, off, len] = it.sh;
  const url = AUDIO_BASE + '/shards/voice_cluster_' + String(shIdx).padStart(3, '0') + '.bin';
  const res = await fetch(url, { headers: { Range: 'bytes=' + off + '-' + (off + len - 1) } });
  const blobUrl = URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: 'audio/webm; codecs=opus' }));
  const p = document.getElementById('player');
  p.style.display = 'block';
  p.src = blobUrl;
  p.play();
}

function exportJson() {
  const blob = new Blob([JSON.stringify(latestRows, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'starred_top_voices.json';
  a.click();
}

async function load() {
  const [topRes, catRes] = await Promise.all([
    fetch('/api/stars/top?limit=300'),
    catalogMap.size ? Promise.resolve(null) : fetch(CATALOG_URL)
  ]);
  const top = await topRes.json();
  if (catRes && catRes.ok) {
    const arr = await catRes.json();
    arr.forEach(x => catalogMap.set(x.id, x));
  }
  document.getElementById('summary').textContent =
    '已有 ' + top.total_users + ' 位用户参与 · 共点亮 ' + top.total_stars + ' 颗星 · 命中 ' + top.items.length + ' 条声音';
  const tb = document.getElementById('tbody');
  if (!top.items.length) {
    tb.innerHTML = '<tr><td colspan="7" class="empty">暂时还没有人点星，快去主站试听并点亮 ★ 吧！</td></tr>';
    latestRows = [];
    return;
  }
  latestRows = top.items.map((r, i) => ({ rank: i + 1, star_count: r.star_count, ...(catalogMap.get(r.audio_id) || { id: r.audio_id }) }));
  tb.innerHTML = latestRows.map((it, i) =>
    '<tr>' +
      '<td>' + (i + 1) + '</td>' +
      '<td class="star">★ ' + it.star_count + '</td>' +
      '<td><button onclick="window._play(' + i + ')">▶</button></td>' +
      '<td>' + (it.source_entity || '-') + '</td>' +
      '<td>' + (it.title || ('#' + it.id)) + '</td>' +
      '<td><span class="tag">' + (it.topic_name || '') + '</span>F0:' + (it.f0 || '-') + 'Hz · 复刻:' + (it.cr || '-') + '</td>' +
      '<td style="font-family:monospace;font-size:12px;color:#9aa3b2;">' + (it.clip_id || it.id) + '</td>' +
    '</tr>'
  ).join('');
  window._play = (idx) => playItem(latestRows[idx]);
}
load();
</script>
</body>
</html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/board')) {
      return new Response(BOARD_HTML, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
      });
    }
    const stub = env.STAR_HUB.get(env.STAR_HUB.idFromName('global-v1'));
    return stub.fetch(request);
  },
};
