import { store } from './store.js';
import { GithubApi } from './github.js';
import { h, esc, fmtTime, toast, confirmBox, nowISO } from './utils.js';

const OPTION_LABELS = {
  品牌: '品牌',
  分类: '分类（多选字段）',
  款式: '款式',
  季节: '季节',
  尺码: '尺码词表（字母码 / 身高码）',
};
const SIZE_FIELDS = ['电子版尺码', '纸质版尺码'];
const MULTI_FIELDS = ['分类', ...SIZE_FIELDS];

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

function optionCount(key) {
  const field = key === '尺码' ? SIZE_FIELDS : key;
  const fields = Array.isArray(field) ? field : [field];
  const used = new Set();
  for (const r of store.patterns) {
    for (const f of fields) {
      const v = r[f];
      for (const x of Array.isArray(v) ? v : [v]) if (x) used.add(x);
    }
  }
  return used.size;
}

function renderOptions() {
  draft = cloneOptions();
  const deleted = Object.fromEntries(Object.keys(OPTION_LABELS).map(k => [k, []]));
  const root = h('<div class="settings-grid"></div>');
  for (const [key, label] of Object.entries(OPTION_LABELS)) {
    const items = draft[key];
    const box = h(`<div class="card opt-box" data-opt="${esc(key)}">
      <h3>${esc(label)}</h3>
      <div class="desc">${items.length} 项 · 现有数据引用 ${optionCount(key)} 项；改名会同步到已有纸样</div>
      <div class="opt-list"></div>
      <div class="opt-add"><input type="text" placeholder="新增选项" data-new><button class="btn small" data-add>添加</button></div>
    </div>`);
    const list = box.querySelector('.opt-list');

    function paint() {
      list.innerHTML = '';
      items.forEach((item, i) => {
        const row = h(`<div class="opt-item">
          <input type="text" value="${esc(item.value)}" data-value>
          ${key === '尺码' ? `<select data-group style="width:88px;flex:none"><option value="字母码" ${item.group === '字母码' ? 'selected' : ''}>字母码</option><option value="身高码" ${item.group === '身高码' ? 'selected' : ''}>身高码</option></select>` : ''}
          ${item.outlier ? '<span class="flag">离群</span>' : ''}
          <button class="btn icon small" data-up title="上移">↑</button>
          <button class="btn icon small" data-down title="下移">↓</button>
          <button class="btn icon small danger" data-del title="删除">×</button>
        </div>`);
        row.querySelector('[data-value]').addEventListener('input', e => { item.value = e.target.value.trim(); });
        row.querySelector('[data-up]')?.addEventListener('click', () => { if (i > 0) { [items[i - 1], items[i]] = [items[i], items[i - 1]]; paint(); } });
        row.querySelector('[data-down]')?.addEventListener('click', () => { if (i < items.length - 1) { [items[i + 1], items[i]] = [items[i], items[i + 1]]; paint(); } });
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
    <div class="page-head"><div><h1>选项配置</h1><p>五类可配置选项，默认值来自原始纸样数据；固定枚举见下方</p></div>
      <div class="head-actions"><button class="btn primary" id="btnSaveOptions">保存配置</button></div></div>
    <div class="card" style="padding:14px;margin-bottom:16px"><h3 style="margin:0 0 8px;font-size:13px">固定枚举（不可改）</h3><div class="fixed-list">
      ${Object.entries(store.config.fixed || {}).map(([k, vals]) => `<span><b>${esc(k)}</b>：${vals.map(esc).join(' / ')}</span>`).join('')}
    </div></div>
    <div class="fixed-list" id="optionRoot"></div>
    <div class="form-section"><div class="hint" style="color:var(--muted)">删除仍在使用的选项会被拒绝；改名会自动同步到所有引用该选项的纸样。</div></div>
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
      newOptions[key] = items.map(it => {
        if (key === '尺码') return { value: it.value, group: it.group || '字母码', ...(it.outlier ? { outlier: true } : {}) };
        return it.value;
      });
    }
    // 检查删除的选项是否仍被引用
    for (const [key, olds] of Object.entries(removed)) {
      if (!olds.length) continue;
      const field = key === '尺码' ? SIZE_FIELDS : key;
      const fields = Array.isArray(field) ? field : [field];
      const hits = store.patterns.filter(r => fields.some(f => {
        const v = r[f];
        const arr = Array.isArray(v) ? v : [v];
        return arr.some(x => olds.includes(x));
      }));
      if (hits.length) {
        toast(`「${key}」中的 ${olds.join('、')} 仍被 ${hits.length} 个纸样使用，请先改名或清空后再删除`, 'error');
        return;
      }
    }
    // 应用到纸样
    let patternsChanged = false;
    for (const r of store.patterns) {
      let changed = false;
      for (const [key, map] of Object.entries(mapping)) {
        if (!Object.keys(map).length) continue;
        const fields = key === '尺码' ? SIZE_FIELDS : [key];
        for (const f of fields) {
          const v = r[f];
          if (Array.isArray(v)) {
            const next = v.map(x => map[x] ?? x);
            if (next.some((x, i) => x !== v[i])) { r[f] = next; changed = true; }
          } else if (map[v]) { r[f] = map[v]; changed = true; }
        }
      }
      if (changed) patternsChanged = true;
    }
    const btn = wrap.querySelector('#btnSaveOptions');
    btn.disabled = true;
    try {
      if (patternsChanged) await store.save('patterns', '根据选项配置批量更新纸样字段');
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
          当前状态：${store.status === 'ready' ? '已连接' : store.status === 'error' ? '连接失败' : '未连接'}<br>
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
