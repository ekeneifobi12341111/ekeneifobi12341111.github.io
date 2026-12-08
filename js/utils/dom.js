export const PLAY_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><polygon points="4,2 14,8 4,14"/></svg>';
export const PAUSE_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="2.5" width="3.2" height="11" rx="1"/><rect x="9.3" y="2.5" width="3.2" height="11" rx="1"/></svg>';
export const STOP_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9"/></svg>';
export const STAR_OUTLINE_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" aria-hidden="true"><polygon points="8,1.6 10,5.7 14.5,6.3 11.2,9.4 12,13.9 8,11.7 4,13.9 4.8,9.4 1.5,6.3 6,5.7"/></svg>';
export const STAR_FILLED_SVG = '<svg viewBox="0 0 16 16" fill="currentColor" stroke="currentColor" stroke-width="1" aria-hidden="true"><polygon points="8,1.6 10,5.7 14.5,6.3 11.2,9.4 12,13.9 8,11.7 4,13.9 4.8,9.4 1.5,6.3 6,5.7"/></svg>';

const UNDO_TOAST_SVG = '<svg class="toast-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';

function escapeHtml(s) {
  return String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
}

let toastTimer = null;
export function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  if (msg && typeof msg === 'object') {
    const iconHtml = msg.icon === 'undo' ? UNDO_TOAST_SVG : '';
    const prefixHtml = msg.prefix ? `<span class="toast-prefix">${escapeHtml(msg.prefix)}</span>` : '';
    const mainHtml = msg.highlight ? `<span class="toast-main">${escapeHtml(msg.highlight)}</span>` : '';
    el.innerHTML = `${iconHtml}${prefixHtml}${mainHtml}`;
  } else {
    el.textContent = String(msg ?? '');
  }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}

export function copyTextSafe(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  }
  fallbackCopy(text);
  return Promise.resolve();
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch (_) {}
  ta.remove();
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const reducedMotionMql = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;
let reducedMotionCached = Boolean(reducedMotionMql?.matches);
reducedMotionMql?.addEventListener?.('change', (e) => { reducedMotionCached = e.matches; });

export function prefersReducedMotion() {
  return reducedMotionCached;
}
