export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function nowISO() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function toast(message, type = '') {
  const root = document.getElementById('toastRoot');
  const node = h(`<div class="toast ${esc(type)}">${esc(message)}</div>`);
  root.appendChild(node);
  setTimeout(() => node.remove(), 3600);
}

export function confirmBox(message) {
  return window.confirm(message);
}

export function debounce(fn, ms = 180) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

export function imageUrl(store, filename) {
  if (!filename) return '';
  // 通过 API 读取私有仓图片，避免把图片暴露到公开站点仓
  return store.imageDataUrl(filename);
}

export function countBy(arr, getter) {
  const m = new Map();
  for (const item of arr) {
    const vals = getter(item);
    for (const v of Array.isArray(vals) ? vals : [vals]) {
      if (!v) continue;
      m.set(v, (m.get(v) || 0) + 1);
    }
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
