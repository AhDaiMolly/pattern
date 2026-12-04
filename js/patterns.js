import { store } from './store.js';
import { h, esc, fmtTime, toast, confirmBox, debounce, countBy } from './utils.js';
import { openModal, closeModal } from './modal.js';

const FILTER_KEYS = ['品牌', '分类', '款式', '季节', '教程', '拥有形态', '计划'];
const state = {
  search: '',
  filters: Object.fromEntries(FILTER_KEYS.map(k => [k, ''])),
  done: '',
  sort: 'updated',
};

function opts(kind) {
  const values = store.config.options?.[kind] || [];
  return values.map(v => typeof v === 'string' ? v : v.value).filter(Boolean);
}

function fixed(kind) { return store.config.fixed?.[kind] || []; }

function selectHtml(name, options, current, placeholder = '全部') {
  return `<select data-filter="${name}">
    <option value="">${esc(placeholder)}</option>
    ${options.map(o => `<option value="${esc(o)}" ${String(current) === String(o) ? 'selected' : ''}>${esc(o)}</option>`).join('')}
  </select>`;
}

function filtered() {
  const q = state.search.trim().toLowerCase();
  let list = store.patterns.filter(r => {
    if (q) {
      const hay = [r['名称'], r['品牌'], r['备注'], r['款式'], ...(r['分类'] || [])].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    for (const key of FILTER_KEYS) {
      const want = state.filters[key];
      if (!want) continue;
      const v = r[key];
      if (Array.isArray(v) ? !v.includes(want) : String(v || '') !== want) return false;
    }
    if (state.done === 'yes' && !r['做过']) return false;
    if (state.done === 'no' && r['做过']) return false;
    return true;
  });
  list = [...list];
  if (state.sort === 'updated') list.sort((a, b) => String(b['更新时间'] || '').localeCompare(String(a['更新时间'] || '')));
  if (state.sort === 'name') list.sort((a, b) => String(a['名称'] || '').localeCompare(String(b['名称'] || ''), 'zh-CN'));
  if (state.sort === 'id') list.sort((a, b) => Number(a.id) - Number(b.id));
  return list;
}

function thumbHtml(record, cls = '') {
  const name = String(record['名称'] || '?').slice(0, 1);
  return `<div class="${cls} thumb-host" data-image="${esc(record['图片'] || '')}">
    ${record['图片'] ? '' : `<span class="initial">${esc(name)}</span>`}
  </div>`;
}

async function fillThumbs(root) {
  for (const host of root.querySelectorAll('.thumb-host')) {
    if (host.dataset.filled) continue;
    host.dataset.filled = '1';
    const filename = host.dataset.image;
    if (!filename) continue;
    const url = await store.imageDataUrl(filename);
    if (url) host.innerHTML = `<img src="${url}" alt="纸样图片">`;
  }
}

function cardHtml(r) {
  const cats = (r['分类'] || []).map(c => `<span class="chip">${esc(c)}</span>`).join('');
  const forms = (r['拥有形态'] || []).map(c => `<span class="chip accent">${esc(c)}</span>`).join('');
  const plan = r['计划'] && r['计划'] !== '未标记'
    ? `<span class="chip ${r['计划'] === '在计划中' ? 'warn' : ''}">${esc(r['计划'])}</span>` : '';
  const done = r['做过'] ? '<span class="chip ok">做过</span>' : '';
  return `<article class="pattern-card" data-id="${r.id}">
    ${thumbHtml(r, 'thumb')}
    <div class="card-body">
      <div class="card-title">${esc(r['名称'] || '（未命名）')}</div>
      <div class="card-sub">${esc(r['品牌'] || '未填品牌')} · ${esc(r['款式'] || '未填款式')} · ${esc(r['季节'] || '未填季节')}</div>
      <div class="chips">${cats}${forms}${plan}${done}</div>
      <div class="card-foot"><span>ID ${r.id}</span><span>${esc(fmtTime(r['更新时间']).slice(0, 10))}</span></div>
    </div>
  </article>`;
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
  const all = store.patterns;
  const total = all.length;
  const doneCount = all.filter(r => r['做过']).length;
  const inPlan = all.filter(r => r['计划'] === '在计划中').length;
  const electronic = all.filter(r => (r['拥有形态'] || []).includes('电子版')).length;
  const paper = all.filter(r => (r['拥有形态'] || []).includes('纸质版')).length;
  const bar = n => total ? Math.max(2, n / total * 100) : 0;

  container.innerHTML = `
    <div class="page-head">
      <div><h1>纸样库</h1><p>共 ${total} 个纸样，支持检索、筛选与编辑</p></div>
      <div class="head-actions">
        <button class="btn" id="btnReload">重新载入</button>
        <button class="btn primary" id="btnAdd">＋ 新增纸样</button>
      </div>
    </div>
    <div class="stats">
      <div class="card stat"><div class="num">${total}</div><div class="label">全部纸样</div><div class="bar"><i style="width:100%"></i></div></div>
      <div class="card stat"><div class="num">${doneCount}</div><div class="label">做过</div><div class="bar"><i style="width:${bar(doneCount)}%"></i></div></div>
      <div class="card stat"><div class="num">${inPlan}</div><div class="label">旧标记：在计划中</div><div class="bar"><i style="width:${bar(inPlan)}%"></i></div></div>
      <div class="card stat"><div class="num">${electronic}</div><div class="label">电子版</div><div class="bar"><i style="width:${bar(electronic)}%"></i></div></div>
      <div class="card stat"><div class="num">${paper}</div><div class="label">纸质版</div><div class="bar"><i style="width:${bar(paper)}%"></i></div></div>
    </div>
    <div class="dist">
      ${distHtml('分类分布', countBy(all, r => r['分类']), total)}
      ${distHtml('款式 Top 6', countBy(all, r => r['款式']), total)}
      ${distHtml('品牌 Top 6', countBy(all, r => r['品牌']), total)}
    </div>
    <div class="card toolbar">
      <div class="search"><input type="text" id="search" placeholder="搜索名称 / 品牌 / 备注 / 款式" value="${esc(state.search)}"></div>
      ${selectHtml('品牌', opts('品牌'), state.filters['品牌'])}
      ${selectHtml('分类', opts('分类'), state.filters['分类'])}
      ${selectHtml('款式', opts('款式'), state.filters['款式'])}
      ${selectHtml('季节', opts('季节'), state.filters['季节'])}
      ${selectHtml('教程', fixed('教程'), state.filters['教程'])}
      ${selectHtml('拥有形态', fixed('拥有形态'), state.filters['拥有形态'])}
      ${selectHtml('计划', fixed('旧计划标记'), state.filters['计划'])}
      <select data-filter="done">
        <option value="">做过：全部</option><option value="yes" ${state.done === 'yes' ? 'selected' : ''}>做过</option><option value="no" ${state.done === 'no' ? 'selected' : ''}>未做过</option>
      </select>
      <select data-filter="sort">
        <option value="updated" ${state.sort === 'updated' ? 'selected' : ''}>按更新时间</option>
        <option value="name" ${state.sort === 'name' ? 'selected' : ''}>按名称</option>
        <option value="id" ${state.sort === 'id' ? 'selected' : ''}>按 ID</option>
      </select>
      <button class="btn small" id="btnReset">重置</button>
      <span class="count" id="resultCount"></span>
    </div>
    <div id="grid" class="grid"></div>`;

  const grid = container.querySelector('#grid');
  const count = container.querySelector('#resultCount');

  function paint() {
    const list = filtered();
    count.textContent = `显示 ${list.length} / ${total}`;
    grid.innerHTML = list.length
      ? list.map(cardHtml).join('')
      : '<div class="empty"><div class="big">◇</div>没有匹配的纸样</div>';
    fillThumbs(grid);
    grid.querySelectorAll('.pattern-card').forEach(card => {
      card.addEventListener('click', () => openPattern(Number(card.dataset.id), app));
    });
  }
  paint();

  const onSearch = debounce(() => { state.search = container.querySelector('#search').value; paint(); }, 160);
  container.querySelector('#search').addEventListener('input', onSearch);
  container.querySelectorAll('[data-filter]').forEach(sel => {
    sel.addEventListener('change', () => {
      const key = sel.dataset.filter;
      if (key === 'done') state.done = sel.value;
      else if (key === 'sort') state.sort = sel.value;
      else state.filters[key] = sel.value;
      paint();
    });
  });
  container.querySelector('#btnReset').addEventListener('click', () => {
    state.search = '';
    for (const k of FILTER_KEYS) state.filters[k] = '';
    state.done = '';
    state.sort = 'updated';
    renderPatterns(container, app);
  });
  container.querySelector('#btnReload').addEventListener('click', async () => {
    try { await store.load(true); toast('已从 GitHub 重新载入', 'ok'); }
    catch (e) { toast(e.message, 'error'); }
  });
  container.querySelector('#btnAdd').addEventListener('click', () => openPattern(null, app));
}

function multiHtml(label, name, options, selected, extra = '') {
  const items = options.map(o => {
    const value = typeof o === 'string' ? o : o.value;
    const note = typeof o === 'object' && o.outlier ? ' *' : '';
    const checked = selected.includes(value) ? 'checked' : '';
    return `<label class="${checked ? 'checked' : ''}"><input type="checkbox" name="${name}" value="${esc(value)}" ${checked}>${esc(value)}${note}</label>`;
  }).join('');
  return `<div class="field ${extra}"><label>${esc(label)}</label><div class="multi-select" data-multi="${name}">${items || '<span style="color:var(--muted);font-size:12px">无可选项，请到配置页添加</span>'}</div></div>`;
}

function optionValues(kind, current) {
  const list = opts(kind);
  if (current && !list.includes(current)) list.unshift(current);
  return list;
}

export function openPattern(id, app) {
  const isNew = id === null;
  const r = isNew
    ? {
        id: Math.max(0, ...store.patterns.map(x => Number(x.id) || 0)) + 1,
        名称: '', 品牌: '', 分类: [], 款式: '', 季节: '', 教程: '未知',
        纸质版尺码: [], 推荐: '未评价', 做过: false, 备注: '',
        创建时间: new Date().toISOString(), 更新时间: new Date().toISOString(),
        拥有形态: [], 计划: '未标记', 电子版尺码: [], 图片: '',
      }
    : store.patterns.find(x => x.id === id);
  if (!r) { toast('纸样不存在', 'error'); return; }

  const body = document.createElement('div');
  body.innerHTML = `
    <div class="form-grid">
      <div class="field"><label>名称 *</label><input type="text" name="名称" value="${esc(r['名称'])}"></div>
      <div class="field"><label>品牌</label><select name="品牌">${optionValues('品牌', r['品牌']).map(o => `<option ${o === r['品牌'] ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>
      <div class="field"><label>款式</label><select name="款式"><option value="">未填</option>${optionValues('款式', r['款式']).map(o => `<option ${o === r['款式'] ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>
      <div class="field"><label>季节</label><select name="季节"><option value="">未填</option>${optionValues('季节', r['季节']).map(o => `<option ${o === r['季节'] ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>
      <div class="field"><label>教程</label><select name="教程">${fixed('教程').map(o => `<option ${o === r['教程'] ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>
      <div class="field"><label>推荐</label><select name="推荐">${fixed('推荐').map(o => `<option ${o === r['推荐'] ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>
      ${multiHtml('分类', '分类', opts('分类'), r['分类'] || [])}
      ${multiHtml('拥有形态', '拥有形态', fixed('拥有形态'), r['拥有形态'] || [])}
      ${multiHtml('电子版尺码', '电子版尺码', store.config.options['尺码'] || [], r['电子版尺码'] || [])}
      ${multiHtml('纸质版尺码', '纸质版尺码', store.config.options['尺码'] || [], r['纸质版尺码'] || [])}
      <div class="field"><label>旧计划标记</label><select name="计划">${fixed('旧计划标记').map(o => `<option ${o === r['计划'] ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>
      <div class="field"><label>状态</label><label style="display:flex;align-items:center;gap:7px;font-weight:400"><input type="checkbox" name="做过" ${r['做过'] ? 'checked' : ''} style="width:16px;height:16px;accent-color:var(--accent)"> 已做过</label></div>
      <div class="field full"><label>备注</label><textarea name="备注">${esc(r['备注'])}</textarea></div>
      <div class="field full"><label>图片</label>
        <div style="display:flex;gap:12px;align-items:center">
          <div class="detail-img" style="width:100px;height:100px" id="imgPreview">${r['图片'] ? '' : '<span style="color:#b6c2cb">暂无</span>'}</div>
          <div style="flex:1">
            <input type="file" id="imgFile" accept="image/*">
            <div class="hint" style="margin-top:6px">自动压缩至 300KB 内，存入私有数据仓；可留空</div>
            <button type="button" class="btn small" id="btnRemoveImg" style="margin-top:8px" ${r['图片'] ? '' : 'disabled'}>移除图片</button>
          </div>
        </div>
      </div>
    </div>
    <div class="form-section">
      <div class="kv">
        <span class="k">创建时间</span><span>${esc(fmtTime(r['创建时间']))}</span>
        <span class="k">更新时间</span><span>${esc(fmtTime(r['更新时间']))}</span>
      </div>
    </div>`;

  const foot = document.createElement('div');
  foot.style.display = 'flex';
  foot.style.gap = '8px';
  foot.style.flexWrap = 'wrap';
  foot.innerHTML = `
    <button class="btn" id="btnPlan" style="margin-right:auto" ${isNew ? 'disabled' : ''}>＋ 创建计划</button>
    <button class="btn danger" id="btnDelete" ${isNew ? 'disabled' : ''}>删除</button>
    <button class="btn" id="btnCancel">取消</button>
    <button class="btn primary" id="btnSave">保存</button>`;

  openModal({ title: isNew ? '新增纸样' : `编辑纸样 · ${r['名称'] || ''}`, body, foot, wide: true });

  // 分类等复选框样式联动
  body.querySelectorAll('[data-multi] input').forEach(box => {
    box.addEventListener('change', () => box.closest('label').classList.toggle('checked', box.checked));
  });

  let pendingImage = null;
  let removedImage = false;
  const preview = body.querySelector('#imgPreview');
  if (r['图片']) store.imageDataUrl(r['图片']).then(url => { if (url) preview.innerHTML = `<img src="${url}" alt="预览">`; });

  body.querySelector('#imgFile').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    pendingImage = file;
    const url = URL.createObjectURL(file);
    preview.innerHTML = `<img src="${url}" alt="预览">`;
  });
  body.querySelector('#btnRemoveImg').addEventListener('click', () => {
    pendingImage = null;
    removedImage = true;
    preview.innerHTML = '<span style="color:#b6c2cb">暂无</span>';
  });

  foot.querySelector('#btnCancel').addEventListener('click', closeModal);
  foot.querySelector('#btnPlan').addEventListener('click', () => {
    if (isNew) { toast('请先保存纸样', 'error'); return; }
    app.createPlanFromPattern(r.id);
  });
  foot.querySelector('#btnDelete').addEventListener('click', async () => {
    if (!confirmBox(`确定删除纸样「${r['名称']}」？此操作会提交一个删除记录到数据仓。`)) return;
    try {
      if (r['图片']) await store.deleteImage(r['图片']);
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
    for (const key of ['名称', '品牌', '款式', '季节', '教程', '推荐', '计划', '备注']) {
      values[key] = body.querySelector(`[name="${key}"]`).value;
    }
    for (const key of ['分类', '拥有形态', '电子版尺码', '纸质版尺码']) {
      values[key] = [...body.querySelectorAll(`[name="${key}"]:checked`)].map(x => x.value);
    }
    values['做过'] = body.querySelector('[name="做过"]').checked;
    const btn = foot.querySelector('#btnSave');
    btn.disabled = true;
    try {
      if (pendingImage) values['图片'] = await store.uploadImage(pendingImage);
      else if (removedImage) values['图片'] = '';
      const target = isNew ? {
        ...r, ...values, 创建时间: new Date().toISOString(), 更新时间: new Date().toISOString(),
      } : { ...r, ...values, 更新时间: new Date().toISOString() };
      if (isNew) store.patterns.unshift(target);
      else {
        const idx = store.patterns.findIndex(x => x.id === r.id);
        store.patterns[idx] = target;
      }
      await store.save('patterns', `${isNew ? '新增' : '编辑'}纸样：${name}`);
      if (removedImage && r['图片']) await store.deleteImage(r['图片']);
      closeModal();
      toast('已保存到 GitHub 私有数据仓', 'ok');
      app.rerender();
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
    }
  });
}
