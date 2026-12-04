import { GithubApi, compressImage } from './github.js';
import { nowISO } from './utils.js';

const LS_TOKEN = 'patternstudio.token';
const LS_REPO = 'patternstudio.repo';
const LS_CACHE = 'patternstudio.cache';

const FILES = {
  patterns: 'patterns.json',
  plans: 'plans.json',
  config: 'config.json',
};

const DEFAULT_CONFIG = {
  version: 1,
  updatedAt: '',
  options: { 品牌: [], 分类: [], 款式: [], 季节: [], 尺码: [] },
  fixed: {
    教程: ['有', '无', '未知'],
    推荐: ['推荐', '不推荐', '未评价'],
    拥有形态: ['电子版', '纸质版'],
    计划阶段: ['待开始', '裁布', '缝纫', '熨烫清洗', '完成'],
    计划状态: ['待安排', '进行中', '已完成', '搁置', '放弃'],
    旧计划标记: ['未标记', '在计划中', '不是现在', '不想做'],
  },
  hints: {},
};

function readLS(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { return null; }
}
function writeLS(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* 容量超限则跳过缓存 */ }
}

class Store {
  constructor() {
    const repoCfg = readLS(LS_REPO) || {};
    this.owner = repoCfg.owner || 'AhDaiMolly';
    this.repoName = repoCfg.repo || 'patterndata';
    this.token = localStorage.getItem(LS_TOKEN) || '';
    this.api = null;
    this.patterns = [];
    this.plans = [];
    this.config = structuredClone(DEFAULT_CONFIG);
    this.shas = {};
    this.status = 'idle';
    this.offline = false;
    this.error = '';
    this.listeners = new Set();
  }

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  notify() { for (const fn of this.listeners) fn(); }

  setToken(token) {
    this.token = (token || '').trim();
    if (this.token) localStorage.setItem(LS_TOKEN, this.token);
    else localStorage.removeItem(LS_TOKEN);
    this.api = this.token ? new GithubApi(this.owner, this.repoName, this.token) : null;
  }

  setRepo(owner, repo) {
    this.owner = owner.trim() || 'AhDaiMolly';
    this.repoName = repo.trim() || 'patterndata';
    writeLS(LS_REPO, { owner: this.owner, repo: this.repoName });
    this.api = this.token ? new GithubApi(this.owner, this.repoName, this.token) : null;
  }

  get connected() { return Boolean(this.api); }
  get canWrite() { return this.connected && !this.offline; }

  cacheSnapshot() {
    writeLS(LS_CACHE, {
      savedAt: nowISO(),
      patterns: this.patterns,
      plans: this.plans,
      config: this.config,
    });
  }

  restoreCache() {
    const cached = readLS(LS_CACHE);
    if (!cached) return false;
    this.patterns = cached.patterns || [];
    this.plans = cached.plans || [];
    this.config = cached.config || structuredClone(DEFAULT_CONFIG);
    return true;
  }

  async load(force = false) {
    if (!this.connected) {
      this.status = 'need-token';
      this.offline = true;
      this.error = '尚未配置访问令牌';
      this.restoreCache();
      this.notify();
      return;
    }
    this.status = 'loading';
    this.error = '';
    this.offline = false;
    this.notify();
    try {
      const entries = await Promise.all(Object.entries(FILES).map(async ([kind, path]) => {
        const got = await this.api.readFile(path);
        return [kind, JSON.parse(got.content), got.sha];
      }));
      const next = {};
      for (const [kind, data, sha] of entries) {
        next[kind] = data;
        this.shas[kind] = sha;
      }
      this.patterns = next.patterns?.records || [];
      this.plans = next.plans?.records || [];
      this.config = { ...structuredClone(DEFAULT_CONFIG), ...(next.config || {}) };
      this.cacheSnapshot();
      this.status = 'ready';
      this.notify();
    } catch (err) {
      const hadCache = this.restoreCache();
      this.status = 'error';
      this.offline = true;
      this.error = err.message || String(err);
      this.notify();
      if (!hadCache) throw err;
    }
  }

  async save(kind, message) {
    if (!this.canWrite) throw new Error('当前为只读状态：请先配置有效的访问令牌');
    const path = FILES[kind];
    const payload = kind === 'config' ? this.config : {
      ...(kind === 'patterns' ? { schemaVersion: 6, dataVersion: 1 } : { version: 1 }),
      updatedAt: nowISO(),
      recordCount: kind === 'patterns' ? this.patterns.length : undefined,
      records: kind === 'patterns' ? this.patterns : this.plans,
    };
    const text = JSON.stringify(payload, (k, v) => v === undefined ? undefined : v, 2) + '\n';
    const sha = await this.api.writeFile(path, text, message, this.shas[kind]);
    this.shas[kind] = sha;
    if (kind === 'config') this.config.updatedAt = nowISO();
    this.cacheSnapshot();
    this.notify();
  }

  imageDataUrl(filename) {
    if (!filename || !this.api) return Promise.resolve('');
    return this.api.imageDataUrl(filename);
  }

  async uploadImage(file) {
    if (!this.canWrite) throw new Error('当前为只读状态，无法上传图片');
    const { blob, filename } = await compressImage(file);
    await this.api.writeBlob(`images/${filename}`, blob, `上传纸样图片 ${filename}`);
    return filename;
  }

  async deleteImage(filename) {
    if (!this.canWrite || !filename) return;
    try {
      const data = await this.api.request(`${this.api.base}/images/${encodeURIComponent(filename)}`);
      await this.api.deleteFile(`images/${filename}`, `删除纸样图片 ${filename}`, data.sha);
      this.api.invalidateImage(filename);
    } catch (_) { /* 图片不存在时忽略 */ }
  }
}

export const store = new Store();
