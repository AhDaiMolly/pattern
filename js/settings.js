import { store } from './store.js';
import { GithubApi } from './github.js';
import { h, esc, fmtTime, toast, confirmBox, nowISO } from './utils.js';

const OPTION_LABELS = {
  品牌: '品牌',
  分类: '分类（多选字段）',
  款式: '款式',
  季节: '季节',
  尺码: '尺码词表（字母码 / 身高码）',
  标签: '标签（多选字段）',
  计划标签: '计划标签（给计划打分组标签）',
};
const SIZE_FIELDS = ['电子版尺码', '纸质版尺码'];
const MULTI_FIELDS = ['分类', ...SIZE_FIELDS];

// 每个选项作用于哪份数据：计划标签作用于计划，其余作用于纸样。
function targetFor(key) {
  if (key === '计划标签') return { rows: store.plans, fields: ['tags'], noun: '计划' };
  if (key === '尺码') return { rows: store.patterns, fields: SIZE_FIELDS, noun: '纸样' };
  return { rows: store.patterns, fields: [key], noun: '纸样' };
}

let tab = 'options';
let draft = null;

function cloneOptions() {
  const out = {};
  for (const key of Object.keys(OPTION_LABELS)) {
    const values = store.config.options?.[key] || [];
    out[key] = values.map(v => {
      if (typeof v === 'string') return { orig: v, value: v, group: '', outlier: false };
      return { orig: v.value, value: v.value, group: v.group || '', outlier: Boolean(v.outlier) };
    });
  }
  return out;
}

function usageCounts(key) {
  const { rows, fields } = targetFor(key);
  const counts = new Map();
  for (const r of rows) {
    for (const f of fields) {
      const v = r[f];
      for (const x of Array.isArray(v) ? v : [v]) if (x) counts.set(x, (counts.get(x) || 0) + 1);
    }
  }
  return counts;
}

function renderOptions() {
  draft = cloneOptions();
  const deleted = Object.fromEntries(Object.keys(OPTION_LABELS).map(k => [k, []]));
  const root = h('<div class="settings-grid"></div>');
  for (const [key, label] of Object.entries(OPTION_LABELS)) {
    const items = draft[key];
    const noun = targetFor(key).noun;
    const box = h(`<div class="card opt-box" data-opt="${esc(key)}">
      <h3>${esc(label)}</h3>
      <div class="desc">${items.length} 项 · 右侧数字为使用该选项的${noun}条数；改名会同步到已有${noun}</div>
      <div class="opt-list"></div>
      <div class="opt-add"><input type="text" placeholder="新增选项" data-new><button class="btn small" data-add>添加</button></div>
    </div>`);
    const list = box.querySelector('.opt-list');

    function paint() {
      list.innerHTML = '';
      const counts = usageCounts(key);
      items.forEach((item, i) => {
        const used = counts.get(item.orig || item.value) || 0;
        const row = h(`<div class="opt-item">
          <input type="text" value="${esc(item.value)}" data-value>
          <span class="use-count" title="使用该选项的${noun}条数">${used} 条</span>
          <button class="btn icon small danger" data-del title="删除">×</button>
        </div>`);
        row.querySelector('[data-value]').addEventListener('input', e => { item.value = e.target.value.trim(); });
        row.querySelector('[data-del]').addEventListener('click', () => {
          if (item.orig) deleted[key].push(item.orig);
          items.splice(i, 1);
          paint();
        });
        list.appendChild(row);
      });
    }
    paint();
    box.querySelector('[data-add]').addEventListener('click', () => {
      const input = box.querySelector('[data-new]');
      const value = input.value.trim();
      if (!value) return;
      if (items.some(x => x.value === value)) { toast('该选项已存在', 'error'); return; }
      items.push({ orig: null, value, group: key === '尺码' ? '字母码' : '', outlier: false });
      deleted[key] = deleted[key].filter(x => x !== value);
      input.value = '';
      paint();
    });
    root.appendChild(box);
  }

  const wrap = h(`<div>
    <div class="page-head"><div><h1>选项配置</h1><p>可配置选项：纸样字段与计划标签分开维护；固定枚举见下方</p></div>
      <div class="head-actions"><button class="btn primary" id="btnSaveOptions">保存配置</button></div></div>
    <div class="card" style="padding:14px;margin-bottom:16px"><h3 style="margin:0 0 8px;font-size:13px">固定枚举（不可改）</h3><div class="fixed-list">
      ${Object.entries(store.config.fixed || {}).map(([k, vals]) => `<span><b>${esc(k)}</b>：${vals.map(esc).join(' / ')}</span>`).join('')}
    </div></div>
    <div class="fixed-list" id="optionRoot"></div>
    <div class="form-section"><div class="hint" style="color:var(--muted)">删除仍在使用的选项时会先提示影响条数，确认后仅从对应数据中解绑该选项（数据本身不变）；改名会自动同步。计划标签只作用于计划，不影响纸样标签。</div></div>
  </div>`);
  wrap.querySelector('#optionRoot').replaceWith(root);
  wrap.querySelector('#optionRoot')?.remove?.();

  wrap.querySelector('#btnSaveOptions').addEventListener('click', async () => {
    const mapping = {};
    const removed = {};
    const newOptions = {};
    for (const key of Object.keys(OPTION_LABELS)) {
      const items = draft[key].filter(x => x.value);
      const names = new Set();
      for (const it of items) {
        if (names.has(it.value)) { toast(`「${key}」中有重复选项：${it.value}`, 'error'); return; }
        names.add(it.value);
      }
      mapping[key] = {};
      for (const it of items) if (it.orig && it.orig !== it.value) mapping[key][it.orig] = it.value;
      removed[key] = [...new Set(deleted[key])];
      newOptions[key] = items.map(it => it.value);
    }
    // 删除仍在使用的选项：按各自的数据源统计影响范围，确认后解绑（不拒绝删除）
    const affected = [];
    for (const [key, olds] of Object.entries(removed)) {
      if (!olds.length) continue;
      const { rows, fields, noun } = targetFor(key);
      const hits = rows.filter(r => fields.some(f => {
        const v = r[f];
        const arr = Array.isArray(v) ? v : [v];
        return arr.some(x => olds.includes(x));
      })).length;
      if (hits) affected.push(`${olds.join('、')}（${hits} 个${noun}）`);
    }
    if (affected.length && !confirmBox(`要删除的选项仍被使用：${affected.join('；')}。确认后会从对应${'数据'}中解绑该选项，其余数据不变。是否继续？`)) return;
    // 逐份数据应用改名与解绑
    const changedByKind = { patterns: false, plans: false };
    for (const key of Object.keys(OPTION_LABELS)) {
      const { rows, fields } = targetFor(key);
      const kind = key === '计划标签' ? 'plans' : 'patterns';
      const map = mapping[key] || {};
      const olds = removed[key] || [];
      for (const r of rows) {
        let changed = false;
        for (const f of fields) {
          const v = r[f];
          if (Array.isArray(v)) {
            let next = v.map(x => map[x] ?? x);
            if (olds.length) next = next.filter(x => !olds.includes(x));
            if (next.some((x, i) => x !== v[i]) || next.length !== v.length) { r[f] = next; changed = true; }
          } else {
            let nv = map[v] ?? v;
            if (olds.includes(nv)) nv = '';
            if (nv !== v) { r[f] = nv; changed = true; }
          }
        }
        if (changed) changedByKind[kind] = true;
      }
    }
    const btn = wrap.querySelector('#btnSaveOptions');
    btn.disabled = true;
    try {
      if (changedByKind.patterns) await store.save('patterns', '根据选项配置批量更新纸样字段');
      if (changedByKind.plans) await store.save('plans', '根据计划标签配置批量更新计划');
      store.config = { ...store.config, options: newOptions, updatedAt: nowISO() };
      await store.save('config', '更新可配置选项');
      toast('配置已保存', 'ok');
      renderSettings(containerRef, appRef);
    } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
  });
  return wrap;
}

let containerRef = null;
let appRef = null;

function renderRepo() {
  const wrap = h(`<div>
    <div class="page-head"><div><h1>仓库与令牌</h1><p>令牌只保存在本浏览器，不会写入站点代码</p></div></div>
    <div class="card" style="padding:18px;max-width:620px">
      <div class="form-grid">
        <div class="field"><label>仓库所有者</label><input type="text" id="owner" value="${esc(store.owner)}"></div>
        <div class="field"><label>数据仓名称</label><input type="text" id="repo" value="${esc(store.repoName)}"></div>
        <div class="field full"><label>访问令牌（fine-grained PAT，需该数据仓 Contents 读写权限）</label>
          <input type="password" id="token" value="${esc(store.token)}" placeholder="github_pat_..."></div>
      </div>
      <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
        <button class="btn" id="btnTest">测试连接</button>
        <button class="btn primary" id="btnSaveToken">保存并重新载入</button>
        <button class="btn danger" id="btnClearToken">清除令牌</button>
      </div>
      <div class="form-section">
        <div class="hint" style="color:var(--muted)">
          当前状态：${!store.token ? '未连接（未配置令牌）' : store.status === 'ready' ? '已连接' : store.status === 'error' ? '连接失败（当前显示离线缓存）' : '令牌已保存，点击「保存并重新载入」同步'}<br>
          ${store.error ? '最近错误：' + esc(store.error) + '<br>' : ''}
          数据仓地址：https://github.com/${esc(store.owner)}/${esc(store.repoName)}
        </div>
      </div>
    </div>
  </div>`);
  wrap.querySelector('#btnTest').addEventListener('click', async () => {
    const api = new GithubApi(wrap.querySelector('#owner').value.trim(), wrap.querySelector('#repo').value.trim(), wrap.querySelector('#token').value.trim());
    if (!api.token) { toast('请先填写令牌', 'error'); return; }
    try {
      const got = await api.readFile('config.json');
      toast(`连接成功：config.json ${got.content.length} 字符`, 'ok');
    } catch (err) { toast(err.message, 'error'); }
  });
  wrap.querySelector('#btnSaveToken').addEventListener('click', async () => {
    store.setRepo(wrap.querySelector('#owner').value.trim(), wrap.querySelector('#repo').value.trim());
    store.setToken(wrap.querySelector('#token').value.trim());
    try {
      await store.load(true);
      toast('已连接并载入数据', 'ok');
    } catch (err) { toast(err.message, 'error'); }
  });
  wrap.querySelector('#btnClearToken').addEventListener('click', () => {
    if (!confirmBox('清除本机保存的令牌？数据不会被删除。')) return;
    store.setToken('');
    renderSettings(containerRef, appRef);
    toast('令牌已清除', 'ok');
  });
  return wrap;
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderData() {
  const wrap = h(`<div>
    <div class="page-head"><div><h1>数据管理</h1><p>数据保存在 GitHub 私有数据仓；此处仅提供导出与缓存管理</p></div></div>
    <div class="card" style="padding:18px;max-width:620px">
      <div class="kv">
        <span class="k">纸样</span><span>${store.patterns.length} 条</span>
        <span class="k">计划</span><span>${store.plans.length} 条</span>
        <span class="k">配置更新</span><span>${esc(fmtTime(store.config?.updatedAt))}</span>
        <span class="k">同步状态</span><span>${esc(store.status)}${store.offline ? '（离线缓存）' : ''}</span>
      </div>
      <div style="display:flex;gap:8px;margin-top:18px;flex-wrap:wrap">
        <button class="btn" id="btnReload2">从 GitHub 重新载入</button>
        <button class="btn" id="btnExport">导出全部数据</button>
        <button class="btn danger" id="btnClearCache">清空本地缓存</button>
      </div>
      <div class="form-section"><div class="hint" style="color:var(--muted)">清空本地缓存不会删除 GitHub 上的任何数据。</div></div>
    </div>
  </div>`);
  wrap.querySelector('#btnReload2').addEventListener('click', async () => {
    try { await store.load(true); toast('已重新载入', 'ok'); }
    catch (err) { toast(err.message, 'error'); }
  });
  wrap.querySelector('#btnExport').addEventListener('click', () => {
    const payload = {
      exportedAt: nowISO(),
      patterns: store.patterns,
      plans: store.plans,
      config: store.config,
    };
    download(`纸样工作台-导出-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2));
    toast('已导出', 'ok');
  });
  wrap.querySelector('#btnClearCache').addEventListener('click', () => {
    if (!confirmBox('确定清空本浏览器的离线缓存？')) return;
    localStorage.removeItem('patternstudio.cache');
    toast('本地缓存已清空', 'ok');
  });
  return wrap;
}

export function renderSettings(container, app) {
  containerRef = container;
  appRef = app;
  container.innerHTML = '';
  const tabs = h(`<div class="tabs">
    <button data-tab="options" class="${tab === 'options' ? 'active' : ''}">选项配置</button>
    <button data-tab="repo" class="${tab === 'repo' ? 'active' : ''}">仓库与令牌</button>
    <button data-tab="data" class="${tab === 'data' ? 'active' : ''}">数据管理</button>
  </div>`);
  container.appendChild(tabs);
  const panel = h('<div></div>');
  container.appendChild(panel);
  function paintPanel() {
    panel.innerHTML = '';
    if (tab === 'options') panel.appendChild(renderOptions());
    else if (tab === 'repo') panel.appendChild(renderRepo());
    else panel.appendChild(renderData());
  }
  paintPanel();
  tabs.querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      tab = btn.dataset.tab;
      tabs.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b === btn));
      paintPanel();
    });
  });
}
