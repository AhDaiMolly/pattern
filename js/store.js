import { GithubApi } from './github.js';
import { nowISO } from './utils.js';

const LS_TOKEN = 'patternstudio.token';
const LS_REPO = 'patternstudio.repo';
const LS_CACHE = 'patternstudio.cache';

const FILES = {
  patterns: 'patterns.json',
  plans: 'plans.json',
  config: 'config.json',
};

const NEW_STAGES = ['未开始', '裁布', '缝纫', '熨烫清洗', '收尾'];
const NEW_STATUSES = ['进行中', '已完成', '时间待定'];

function daysInclusive(start, end) {
  const a = new Date(`${start}T00:00:00`), b = new Date(`${end}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || a > b) return 0;
  return Math.round((b - a) / 86400000) + 1;
}

function normalizePlan(plan) {
  const p = { ...plan };
  const oldStage = p.stage;
  if (!NEW_STAGES.includes(p.stage)) p.stage = (oldStage === '待开始' || oldStage === '完成') ? (oldStage === '完成' ? '收尾' : '未开始') : '未开始';
  // 状态只由时间安排决定，不再按阶段进度推导：有具体日期即进行中，否则时间待定；归档保留已完成。
  const hasDate = !p.dateTBD && Boolean(String(p.startDate || '').trim() || String(p.dueDate || '').trim());
  if (p.status !== '已完成') p.status = hasDate ? '进行中' : '时间待定';
  if (!Array.isArray(p.tags)) p.tags = [];
  if (typeof p.title !== 'string') p.title = '';
  const s = String(p.startDate || '').trim(), e = String(p.dueDate || '').trim();
  const n = s && e ? daysInclusive(s, e) : 0;
  if (n > 0) p.durationDays = n;
  return p;
}

const DEFAULT_CONFIG = {
  version: 4,
  updatedAt: '',
  options: { 品牌: [], 分类: [], 款式: [], 季节: [], 尺码: [], 标签: [], 计划标签: [] },
  fixed: {
    教程: ['有', '无', '未知'],
    拥有形态: ['电子版', '纸质版'],
    计划阶段: NEW_STAGES,
    计划状态: NEW_STATUSES,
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
    this.api = this.token ? new GithubApi(this.owner, this.repoName, this.token) : null;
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

  get connected() {
    // 令牌从本地恢复后可能没有即时重建 API 客户端，这里做惰性兜底，
    // 保证刷新页面或切换页面后不会因为 api 为空而误判为「未连接」。
    if (!this.api && this.token) this.api = new GithubApi(this.owner, this.repoName, this.token);
    return Boolean(this.api);
  }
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
    this.plans = (cached.plans || []).map(normalizePlan);
    this.config = cached.config || structuredClone(DEFAULT_CONFIG);
    this.config.options = { ...DEFAULT_CONFIG.options, ...(this.config.options || {}) };
    this.config.fixed = { ...DEFAULT_CONFIG.fixed, ...(this.config.fixed || {}) };
    delete this.config.fixed['推荐'];
    delete this.config.fixed['旧计划标记'];
    for (const r of this.patterns) {
      delete r['推荐'];
      if (!Array.isArray(r['标签'])) r['标签'] = [];
    }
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
      this.plans = (next.plans?.records || []).map(normalizePlan);
      this.config = { ...structuredClone(DEFAULT_CONFIG), ...(next.config || {}) };
      this.config.options = { ...DEFAULT_CONFIG.options, ...(this.config.options || {}) };
      this.config.fixed = { ...DEFAULT_CONFIG.fixed, ...(this.config.fixed || {}) };
      delete this.config.fixed['推荐'];
      delete this.config.fixed['旧计划标记'];
      for (const r of this.patterns) {
        delete r['推荐'];
        if (!Array.isArray(r['标签'])) r['标签'] = [];
      }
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
      ...(kind === 'patterns' ? { schemaVersion: 8, dataVersion: 3 } : { version: 1 }),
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

}

export const store = new Store();
