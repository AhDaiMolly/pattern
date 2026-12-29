import { store } from './store.js';
import { esc, fmtTime, toast, confirmBox, debounce, countBy } from './utils.js';
import { openModal, closeModal } from './modal.js';

const FILTER_KEYS = ['品牌', '分类', '款式', '季节', '标签', '教程', '拥有形态'];
const NONE_FILTER = '__none__'; // 筛选「无标签」等特殊值：该字段为空
const FIXED_KEYS = new Set(['教程', '拥有形态']);
const FILTER_LABELS = {
  品牌: '品牌', 分类: '分类', 款式: '款式', 季节: '季节',
  标签: '标签', 教程: '教程', 拥有形态: '形态', done: '做过',
};
const state = {
  search: '',
  filters: Object.fromEntries(FILTER_KEYS.map(k => [k, ''])),
  done: '',
};

function opts(kind) { return store.config.options?.[kind] || []; }
function fixed(kind) { return store.config.fixed?.[kind] || []; }

function filterRowHtml(key, label, options, current, labels = {}) {
  if (!options.length) return '';
  const buttons = [
    `<button type="button" class="filter-chip ${current ? '' : 'active'}" data-filter-key="${esc(key)}" data-filter-val="">全部</button>`,
    ...options.map(o => `<button type="button" class="filter-chip ${String(current) === String(o) ? 'active' : ''}" data-filter-key="${esc(key)}" data-filter-val="${esc(o)}">${esc(labels[o] || o)}</button>`),
  ].join('');
  return `<div class="filter-row"><span class="filter-row-label">${esc(label)}</span><div class="filter-chips">${buttons}</div></div>`;
}

function filtered() {
  const q = state.search.trim().toLowerCase();
  const list = store.patterns.filter(r => {
    if (q) {
      const hay = [r['名称'], r['品牌'], r['备注'], r['款式'], ...(r['分类'] || []), ...(r['标签'] || [])].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    for (const key of FILTER_KEYS) {
      const want = state.filters[key];
      if (!want) continue;
      const v = r[key];
      if (want === NONE_FILTER) {
        const empty = Array.isArray(v) ? !v.filter(Boolean).length : !String(v || '').trim();
        if (!empty) return false;
        continue;
      }
      if (Array.isArray(v) ? !v.includes(want) : String(v || '') !== want) return false;
    }
    if (state.done === 'yes' && !r['做过']) return false;
    if (state.done === 'no' && r['做过']) return false;
    return true;
  });
  return [...list].sort((a, b) => String(a['名称'] || '').localeCompare(String(b['名称'] || ''), 'zh-CN'));
}

function starsHtml(score) {
  // 未评分（字段缺失 / null / 空）显示横线；评分为 0 显示五颗空心星，与未评分区分。
  if (score === null || score === undefined || score === '') return '<span class="muted-dash">—</span>';
  const n = Math.max(0, Math.min(5, Number(score) || 0));
  return `<span class="stars${n ? '' : ' zero'}" title="${n} 星">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>`;
}

function rowHtml(r) {
  const cats = (r['分类'] || []).map(c => `<span class="chip">${esc(c)}</span>`).join('') || '<span class="muted-dash">—</span>';
  const tags = (r['标签'] || []).map(c => `<span class="chip accent">${esc(c)}</span>`).join('') || '<span class="muted-dash">—</span>';
  // 状态栏只反映「做过」，不再标记「在计划中」（计划完成归档后该标记会残留，已移除）。
  const badges = r['做过'] ? '<span class="chip ok">做过</span>' : '<span class="muted-dash">—</span>';
  return `<div class="pattern-row" data-id="${r.id}">
    <div class="pr-name" title="${esc(r['名称'])}">${esc(r['名称'] || '（未命名）')}</div>
    <div class="pr-brand" title="${esc(r['品牌'])}">${esc(r['品牌'] || '—')}</div>
    <div class="pr-cats">${cats}</div>
    <div class="pr-style" title="${esc(r['款式'])}">${esc(r['款式'] || '—')}</div>
    <div class="pr-tags">${tags}</div>
    <div class="pr-score">${starsHtml(r['评分'])}</div>
    <div class="pr-status">${badges}</div>
  </div>`;
}

function statBar(label, n, total) {
  const pct = total ? Math.max(2, n / total * 100) : 0;
  return `<div class="card stat"><div class="num">${n}</div><div class="label">${esc(label)}</div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
}

function distHtml(title, pairs, total) {
  const top = pairs.slice(0, 6);
  return `<div class="card dist-box"><h3>${esc(title)}</h3>
    ${top.map(([name, n]) => `<div class="dist-row">
      <span class="name" title="${esc(name)}">${esc(name)}</span>
      <span class="track"><i style="width:${total ? Math.max(3, n / total * 100) : 0}%"></i></span>
      <span class="val">${n}</span>
    </div>`).join('') || '<div style="color:var(--muted);font-size:12px">暂无数据</div>'}
  </div>`;
}

export function renderPatterns(container, app) {
  container.innerHTML = `
    <div class="page-head">
      <div><h1>数据库</h1><p>共 ${store.patterns.length} 个纸样，支持检索、筛选与编辑</p></div>
      <div class="head-actions">
        <button class="btn" id="btnReload">重新载入</button>
        <button class="btn primary" id="btnAdd">＋ 新增纸样</button>
      </div>
    </div>
    <div id="statsRoot"></div>
    <div id="distRoot"></div>
    <div class="card toolbar">
      <div class="search"><input type="text" id="search" placeholder="搜索名称 / 品牌 / 标签 / 备注 / 款式" value="${esc(state.search)}"></div>
      <button class="btn small" id="btnReset">重置</button>
      <span class="count" id="resultCount"></span>
    </div>
    <div class="card filter-panel">
      ${filterRowHtml('品牌', FILTER_LABELS['品牌'], opts('品牌'), state.filters['品牌'])}
      ${filterRowHtml('分类', FILTER_LABELS['分类'], opts('分类'), state.filters['分类'])}
      ${filterRowHtml('款式', FILTER_LABELS['款式'], opts('款式'), state.filters['款式'])}
      ${filterRowHtml('季节', FILTER_LABELS['季节'], opts('季节'), state.filters['季节'])}
      ${filterRowHtml('标签', FILTER_LABELS['标签'], [...opts('标签'), NONE_FILTER], state.filters['标签'], { [NONE_FILTER]: '无标签' })}
      ${filterRowHtml('教程', FILTER_LABELS['教程'], fixed('教程'), state.filters['教程'])}
      ${filterRowHtml('拥有形态', FILTER_LABELS['拥有形态'], fixed('拥有形态'), state.filters['拥有形态'])}
      ${filterRowHtml('done', '做过', ['yes', 'no'], state.done, { yes: '做过', no: '未做过' })}
    </div>
    <div class="pattern-list" id="grid">
      <div class="pattern-list-head"><span>名称</span><span>品牌</span><span>分类</span><span>款式</span><span>标签</span><span>评分</span><span>状态</span></div>
      <div id="rows"></div>
    </div>`;

  const rows = container.querySelector('#rows');
  const count = container.querySelector('#resultCount');
  const statsRoot = container.querySelector('#statsRoot');
  const distRoot = container.querySelector('#distRoot');

  function paint() {
    const list = filtered();
    const total = list.length;
    count.textContent = `显示 ${total} / ${store.patterns.length}`;
    statsRoot.innerHTML = `<div class="stats">
      ${statBar('筛选结果', total, store.patterns.length || 1)}
      ${statBar('做过', list.filter(r => r['做过']).length, total)}
      ${statBar('电子版', list.filter(r => (r['拥有形态'] || []).includes('电子版')).length, total)}
      ${statBar('纸质版', list.filter(r => (r['拥有形态'] || []).includes('纸质版')).length, total)}
      ${statBar('有教程', list.filter(r => r['教程'] === '有').length, total)}
    </div>`;
    distRoot.innerHTML = `<div class="dist">
      ${distHtml('分类分布', countBy(list, r => r['分类']), total)}
      ${distHtml('款式 Top 6', countBy(list, r => r['款式']), total)}
      ${distHtml('品牌 Top 6', countBy(list, r => r['品牌']), total)}
    </div>`;
    rows.innerHTML = list.length
      ? list.map(r => rowHtml(r)).join('')
      : '<div class="empty"><div class="big">◇</div>没有匹配的纸样</div>';
    rows.querySelectorAll('.pattern-row').forEach(row => {
      row.addEventListener('click', () => openPattern(Number(row.dataset.id), app));
    });
    container.querySelectorAll('[data-filter-key]').forEach(btn => {
      const key = btn.dataset.filterKey;
      const current = key === 'done' ? state.done : state.filters[key];
      btn.classList.toggle('active', String(current || '') === (btn.dataset.filterVal || ''));
    });
  }
  paint();

  container.querySelector('#search').addEventListener('input', debounce(() => {
    state.search = container.querySelector('#search').value;
    paint();
  }, 160));
  container.querySelectorAll('[data-filter-key]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.filterKey;
      const val = btn.dataset.filterVal || '';
      if (key === 'done') state.done = val;
      else state.filters[key] = val;
      paint();
    });
  });
  container.querySelector('#btnReset').addEventListener('click', () => {
    state.search = '';
    for (const k of FILTER_KEYS) state.filters[k] = '';
    state.done = '';
    renderPatterns(container, app);
  });
  container.querySelector('#btnReload').addEventListener('click', async () => {
    try { await store.load(true); toast('已从 GitHub 重新载入', 'ok'); }
    catch (e) { toast(e.message, 'error'); }
  });
  container.querySelector('#btnAdd').addEventListener('click', () => openPattern(null, app));
}

function multiHtml(label, name, options, selected) {
  const items = options.map(o => {
    const value = typeof o === 'string' ? o : o.value;
    const checked = selected.includes(value) ? 'checked' : '';
    return `<label class="${checked ? 'checked' : ''}"><input type="checkbox" name="${name}" value="${esc(value)}" ${checked}>${esc(value)}</label>`;
  }).join('');
  return `<div class="field"><label>${esc(label)}</label><div class="multi-select" data-multi="${name}">${items || '<span style="color:var(--muted);font-size:12px">无可选项，请到配置页添加</span>'}</div></div>`;
}

function optionValues(kind, current) {
  const list = [...(FIXED_KEYS.has(kind) ? fixed(kind) : opts(kind))];
  if (current && !list.includes(current)) list.unshift(current);
  return list;
}

// 可搜索单选下拉：选项多时不再受原生 select 展开高度限制，列表可滚动、可搜索、自动上下展开。
function comboHtml(label, name, current, { allowEmpty = false } = {}) {
  const list = optionValues(name, current);
  const values = allowEmpty ? ['', ...list] : list;
  return `<div class="field"><label>${esc(label)}${list.length > 10 ? ` <span class="combo-count">${list.length} 项 · 可搜索</span>` : ''}</label>
    <div class="combo" data-combo="${name}">
      <div class="combo-control">
        <input type="text" class="combo-input" value="${esc(allowEmpty && !current ? '未填' : current)}" placeholder="选择${esc(label)}" readonly autocomplete="off">
        <button type="button" class="combo-trigger" title="展开选项">▾</button>
      </div>
      <div class="combo-pop" hidden>
        <input type="text" class="combo-search" placeholder="输入关键字筛选…" autocomplete="off">
        <div class="combo-options">${values.map(o => `<button type="button" class="combo-opt ${o === current ? 'sel' : ''}" data-val="${esc(o)}">${esc(o || '未填')}</button>`).join('')}</div>
      </div>
      <input type="hidden" name="${name}" value="${esc(current || '')}">
    </div>
  </div>`;
}

function bindCombos(root) {
  const combos = [...root.querySelectorAll('[data-combo]')];
  const closeAll = except => {
    for (const c of combos) {
      if (c === except) continue;
      c.querySelector('.combo-pop').hidden = true;
      c.classList.remove('up');
    }
  };
  for (const box of combos) {
    const input = box.querySelector('.combo-input');
    const trigger = box.querySelector('.combo-trigger');
    const pop = box.querySelector('.combo-pop');
    const search = box.querySelector('.combo-search');
    const optsEl = box.querySelector('.combo-options');
    const hidden = box.querySelector('input[type="hidden"]');
    const hasEmpty = box.querySelector('.combo-opt[data-val=""]');

    const paint = () => {
      const q = search.value.trim().toLowerCase();
      let shown = 0;
      optsEl.querySelectorAll('.combo-opt').forEach(opt => {
        const text = opt.dataset.val === '' ? '未填' : opt.dataset.val;
        const hit = !q || text.toLowerCase().includes(q);
        opt.hidden = !hit;
        if (hit) shown++;
      });
      let empty = optsEl.querySelector('.combo-empty');
      if (!shown) {
        if (!empty) { empty = document.createElement('div'); empty.className = 'combo-empty'; empty.textContent = '无匹配选项'; optsEl.appendChild(empty); }
        empty.hidden = false;
      } else if (empty) empty.hidden = true;
    };
    const open = () => {
      closeAll(box);
      const rect = box.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom;
      box.classList.toggle('up', below < 270 && rect.top > below);
      pop.hidden = false;
      search.value = '';
      paint();
      search.focus();
    };
    const close = () => { pop.hidden = true; box.classList.remove('up'); };
    const choose = val => {
      hidden.value = val;
      input.value = hasEmpty && !val ? '未填' : val;
      optsEl.querySelectorAll('.combo-opt').forEach(o => o.classList.toggle('sel', o.dataset.val === val));
      close();
      input.focus();
    };
    input.addEventListener('click', open);
    trigger.addEventListener('click', e => { e.stopPropagation(); if (pop.hidden) open(); else close(); });
    search.addEventListener('input', paint);
    search.addEventListener('keydown', e => {
      if (e.key === 'Escape') { close(); input.focus(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const vis = [...optsEl.querySelectorAll('.combo-opt')].filter(o => !o.hidden);
        if (!vis.length) return;
        e.preventDefault();
        const cur = vis.findIndex(o => o.classList.contains('hl'));
        const next = e.key === 'ArrowDown' ? Math.min(vis.length - 1, cur + 1) : Math.max(0, cur < 0 ? 0 : cur - 1);
        vis.forEach(o => o.classList.remove('hl'));
        vis[next].classList.add('hl');
        vis[next].scrollIntoView({ block: 'nearest' });
      }
      if (e.key === 'Enter') {
        const vis = [...optsEl.querySelectorAll('.combo-opt')].filter(o => !o.hidden);
        const target = vis.find(o => o.classList.contains('hl')) || vis[0];
        if (target) { e.preventDefault(); choose(target.dataset.val); }
      }
    });
    optsEl.addEventListener('mousedown', e => {
      const opt = e.target.closest('.combo-opt');
      if (!opt) return;
      e.preventDefault();
      choose(opt.dataset.val);
    });
  }
  const onDocDown = e => { if (!combos.some(c => c.contains(e.target))) closeAll(null); };
  document.addEventListener('mousedown', onDocDown);
  return () => document.removeEventListener('mousedown', onDocDown);
}

export function openPattern(id, app) {
  const isNew = id === null;
  const r = isNew
    ? {
        id: Math.max(0, ...store.patterns.map(x => Number(x.id) || 0)) + 1,
        名称: '', 品牌: opts('品牌')[0] || '', 分类: [], 款式: '', 季节: '', 教程: '未知',
        做过: false, 备注: '', 创建时间: new Date().toISOString(), 更新时间: new Date().toISOString(),
        拥有形态: [], 电子版尺码: [], 纸质版尺码: [], 标签: [],
      }
    : store.patterns.find(x => x.id === id);
  if (!r) { toast('纸样不存在', 'error'); return; }

  const body = document.createElement('div');
  body.innerHTML = `
    <div class="form-grid">
      <div class="field"><label>名称 *</label><input type="text" name="名称" value="${esc(r['名称'])}"></div>
      ${comboHtml('品牌', '品牌', r['品牌'])}
      ${comboHtml('款式', '款式', r['款式'], { allowEmpty: true })}
      ${comboHtml('季节', '季节', r['季节'], { allowEmpty: true })}
      ${comboHtml('教程', '教程', r['教程'])}
      ${multiHtml('分类', '分类', opts('分类'), r['分类'] || [])}
      ${multiHtml('标签', '标签', opts('标签'), r['标签'] || [])}
      ${multiHtml('拥有形态', '拥有形态', fixed('拥有形态'), r['拥有形态'] || [])}
      ${multiHtml('电子版尺码', '电子版尺码', opts('尺码'), r['电子版尺码'] || [])}
      ${multiHtml('纸质版尺码', '纸质版尺码', opts('尺码'), r['纸质版尺码'] || [])}
      <div class="field"><label>状态</label><label style="display:flex;align-items:center;gap:7px;font-weight:400"><input type="checkbox" name="做过" ${r['做过'] ? 'checked' : ''} style="width:16px;height:16px;accent-color:var(--accent)"> 已做过</label></div>
      <div class="field"><label>评分</label><div class="star-picker" data-score="${r['评分'] === undefined || r['评分'] === null || r['评分'] === '' ? '' : Number(r['评分'])}">
        <button type="button" class="star-btn" data-score="1" title="1 星">★</button>
        <button type="button" class="star-btn" data-score="2" title="2 星">★</button>
        <button type="button" class="star-btn" data-score="3" title="3 星">★</button>
        <button type="button" class="star-btn" data-score="4" title="4 星">★</button>
        <button type="button" class="star-btn" data-score="5" title="5 星">★</button>
        <button type="button" class="star-clear" title="清除评分">清除</button>
      </div></div>
      <div class="field full"><label>备注</label><textarea name="备注">${esc(r['备注'])}</textarea></div>
    </div>
    <div class="form-section">
      <div class="kv">
        <span class="k">创建时间</span><span>${esc(fmtTime(r['创建时间']))}</span>
        <span class="k">更新时间</span><span>${esc(fmtTime(r['更新时间']))}</span>
      </div>
    </div>`;

  const foot = document.createElement('div');
  foot.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
  foot.innerHTML = `
    <button class="btn" id="btnPlan" style="margin-right:auto" ${isNew ? 'disabled' : ''}>＋ 创建计划</button>
    <button class="btn danger" id="btnDelete" ${isNew ? 'disabled' : ''}>删除</button>
    <button class="btn" id="btnCancel">取消</button>
    <button class="btn primary" id="btnSave">保存</button>`;

  const unbindCombos = bindCombos(body);
  openModal({ title: isNew ? '新增纸样' : `编辑纸样 · ${r['名称'] || ''}`, body, foot, wide: true, onClose: unbindCombos });

  body.querySelectorAll('[data-multi] input').forEach(box => {
    box.addEventListener('change', () => box.closest('label').classList.toggle('checked', box.checked));
  });

  const starPicker = body.querySelector('.star-picker');
  function paintStars(score) {
    starPicker.dataset.score = score === '' ? '' : String(score);
    starPicker.querySelectorAll('.star-btn').forEach(btn => {
      btn.classList.toggle('on', score !== '' && Number(btn.dataset.score) <= score);
    });
  }
  paintStars(starPicker.dataset.score);
  starPicker.querySelectorAll('.star-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = Number(btn.dataset.score);
      paintStars(starPicker.dataset.score === String(v) ? '' : v);
    });
  });
  starPicker.querySelector('.star-clear').addEventListener('click', () => paintStars(''));

  foot.querySelector('#btnCancel').addEventListener('click', closeModal);
  foot.querySelector('#btnPlan').addEventListener('click', () => {
    if (isNew) { toast('请先保存纸样', 'error'); return; }
    app.createPlanFromPattern(r.id);
  });
  foot.querySelector('#btnDelete').addEventListener('click', async () => {
    if (!confirmBox(`确定删除纸样「${r['名称']}」？此操作会提交一个删除记录到数据仓。`)) return;
    try {
      const idx = store.patterns.findIndex(x => x.id === r.id);
      if (idx >= 0) store.patterns.splice(idx, 1);
      await store.save('patterns', `删除纸样：${r['名称']}`);
      closeModal();
      toast('已删除', 'ok');
      app.rerender();
    } catch (err) { toast(err.message, 'error'); }
  });
  foot.querySelector('#btnSave').addEventListener('click', async () => {
    const name = body.querySelector('[name="名称"]').value.trim();
    if (!name) { toast('请填写名称', 'error'); return; }
    const values = {};
    for (const key of ['名称', '品牌', '款式', '季节', '教程', '备注']) {
      values[key] = body.querySelector(`[name="${key}"]`).value;
    }
    for (const key of ['分类', '标签', '拥有形态', '电子版尺码', '纸质版尺码']) {
      values[key] = [...body.querySelectorAll(`[name="${key}"]:checked`)].map(x => x.value);
    }
    values['做过'] = body.querySelector('[name="做过"]').checked;
    const rawScore = body.querySelector('.star-picker').dataset.score;
    values['评分'] = rawScore === '' ? null : Number(rawScore);
    const btn = foot.querySelector('#btnSave');
    btn.disabled = true;
    try {
      const target = isNew ? {
        ...r, ...values, 创建时间: new Date().toISOString(), 更新时间: new Date().toISOString(),
      } : { ...r, ...values, 更新时间: new Date().toISOString() };
      if (isNew) store.patterns.unshift(target);
      else {
        const idx = store.patterns.findIndex(x => x.id === r.id);
        store.patterns[idx] = target;
      }
      await store.save('patterns', `${isNew ? '新增' : '编辑'}纸样：${name}`);
      closeModal();
      toast('已保存到 GitHub 私有数据仓', 'ok');
      app.rerender();
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
    }
  });
}
