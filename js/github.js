const API = 'https://api.github.com';

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function base64ToUtf8(str) {
  const bin = atob(str.replace(/\s/g, ''));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(blob);
  });
}

export class GithubApi {
  constructor(owner, repo, token) {
    this.owner = owner;
    this.repo = repo;
    this.token = token;
    this.imageCache = new Map();
  }

  get base() {
    return `${API}/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/contents`;
  }

  async request(url, options = {}) {
    const headers = {
      'Accept': 'application/vnd.github+json',
      'Authorization': `Bearer ${this.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.headers || {}),
    };
    const res = await fetch(url, { ...options, headers });
    if (res.status === 404) {
      const err = new Error('仓库或文件不存在（请检查仓库名、令牌权限与文件路径）');
      err.status = 404;
      throw err;
    }
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).message || ''; } catch (_) { /* ignore */ }
      const err = new Error(`GitHub API ${res.status}：${detail || res.statusText}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  async readFile(path) {
    const data = await this.request(`${this.base}/${path.split('/').map(encodeURIComponent).join('/')}`);
    return { content: base64ToUtf8(data.content || ''), sha: data.sha };
  }

  async writeFile(path, content, message, sha) {
    const payload = { message, content: utf8ToBase64(content) };
    if (sha) payload.sha = sha;
    const result = await this.request(`${this.base}/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return result?.content?.sha || '';
  }

  async writeBlob(path, blob, message, sha) {
    const b64 = await blobToBase64(blob);
    const payload = { message, content: b64 };
    if (sha) payload.sha = sha;
    return this.request(`${this.base}/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  async deleteFile(path, message, sha) {
    return this.request(`${this.base}/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, sha }),
    });
  }

  async imageDataUrl(filename) {
    if (this.imageCache.has(filename)) return this.imageCache.get(filename);
    try {
      const data = await this.request(`${this.base}/images/${encodeURIComponent(filename)}`);
      const b64 = (data.content || '').replace(/\s/g, '');
      const ext = filename.split('.').pop().toLowerCase();
      const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      const url = `data:${mime};base64,${b64}`;
      this.imageCache.set(filename, url);
      return url;
    } catch (_) {
      return '';
    }
  }

  invalidateImage(filename) {
    this.imageCache.delete(filename);
  }
}

/** 压缩图片到目标大小以内，返回 { blob, filename } */
export async function compressImage(file, maxBytes = 300 * 1024) {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件');
  const bitmap = await createImageBitmap(file);
  let scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  let quality = 0.82;
  let blob;
  for (let i = 0; i < 8; i++) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob.size <= maxBytes) break;
    quality -= 0.1;
    if (quality < 0.5) { quality = 0.6; scale *= 0.78; }
  }
  bitmap.close?.();
  const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  return { blob, filename: `p-${stamp}.jpg` };
}
