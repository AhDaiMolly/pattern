import { store } from './store.js';
import { h, esc, fmtTime, fmtDate, toast, confirmBox, nowISO, uid, debounce } from './utils.js';
import { openModal, closeModal } from './modal.js';

const STAGES = () => store.config.fixed?.['计划阶段'] || ['待开始', '裁布', '缝纫', '熨烫清洗', '完成'];
const STATUSES = () => store.config.fixed?.['计划状态'] || ['待安排', '进行中', '已完成', '搁置', '放弃'];

const state = { status: '', stage: '' };

function patternOf(plan) {
  return store.patterns.find(p => p.id === plan.patternId);
}

function stageIndex(stage) {
  const i = STAGES().indexOf(stage);
  return i < 0 ? 0 : i;
}

function planTitle(plan) {
  const p = patternOf(plan);
  return plan.title || p?.['名称'] || '（纸样已删除）';
}

function renderRow(plan) {
  const p = patternOf(plan);
  const idx = stageIndex(plan.stage);
  const total = Math.max(1, STAGES().length - 1);
  const percent = Math.round(idx / total * 100);
  const status = plan.status || '待安排';
  const badgeCls = status === '已完成' ? 'done' : status === '待安排' ? 'idle' : '';
  const img = p?.['图片'];
  const thumbId = `plan-thumb-${plan.id}`;
  return `<article class="card plan-row" data-id="${esc(plan.id)}">
    <div class="plan-thumb" id="${thumbId}">${img ? '' : `<span>${esc(String(planTitle(plan)).slice(0, 1))}</span>`}</div>
    <div class="plan-main">
      <div class="plan-title">${esc(planTitle(plan))}</div>
      <div class="plan-meta">
        ${p ? esc(p['品牌'] || '') + (p['款式'] ? ' · ' + esc(p['款式']) : '') : '纸样已删除'}
        ${plan.startDate || plan.dueDate ? ` · ${esc(fmtDate(plan.startDate))} → ${esc(fmtDate(plan.dueDate))}` : ' · 未设时间'}
        · 材料 ${(plan.materials || []).filter(m => m.done).length}/${(plan.materials || []).length}
      </div>
      <div class="stages">${STAGES().map((s, i) => `<span class="stage-pip ${i <= idx ? 'done' : ''}" title="${esc(s)}"></span>`).join('')}</div>
    </div>
    <div class="plan-right">
      <span class="badge ${badgeCls}">${esc(plan.stage || '待开始')}</span>
      <div style="color:var(--muted);font-size:11px;margin-top:5px">${percent}% · ${esc(status)}</div>
    </div>
  </article>`;
}

function fillThumbs(root) {
  for (const el of root.querySelectorAll('[id^="plan-thumb-"]')) {
    const id = el.id.replace('plan-thumb-', '');
    const plan = store.plans.find(p => p.id === id);
    const filename = plan && patternOf(plan)?.['图片'];
    if (!filename) continue;
    store.imageDataUrl(filename).then(url => { if (url) el.innerHTML = `<img src="${url}" alt="纸样图片">`; });
  }
}

export function renderPlans(container, app) {
  const all = store.plans;
  const list = all.filter(p =>
    (!state.status || p.status === state.status) && (!state.stage || p.stage === state.stage)
  ).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

  const doing = all.filter(p => p.status === '进行中').length;
  const done = all.filter(p => p.status === '已完成').length;

  container.innerHTML = `
    <div class="page-head">
      <div><h1>缝纫计划</h1><p>一个计划对应一个纸样，记录时间、材料与进度</p></div>
      <div class="head-actions">
        <button class="btn" id="btnReload">重新载入</button>
        <button class="btn primary" id="btnNew">＋ 新建计划</button>
      </div>
    </div>
    <div class="stats">
      <div class="card stat"><div class="num">${all.length}</div><div class="label">全部计划</div><div class="bar"><i style="width:100%"></i></div></div>
      <div class="card stat"><div class="num">${doing}</div><div class="label">进行中</div><div class="bar"><i style="width:${all.length ? doing / all.length * 100 : 0}%"></i></div></div>
      <div class="card stat"><div class="num">${done}</div><div class="label">已完成</div><div class="bar"><i style="width:${all.length ? done / all.length * 100 : 0}%"></i></div></div>
    </div>
    <div class="card toolbar">
      <select id="filterStatus"><option value="">状态：全部</option>${STATUSES().map(s => `<option ${state.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
      <select id="filterStage"><option value="">阶段：全部</option>${STAGES().map(s => `<option ${state.stage === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
      <span class="count">显示 ${list.length} / ${all.length}</span>
    </div>
    <div class="plan-list" id="planList">
      ${list.length ? list.map(renderRow).join('') : '<div class="card empty"><div class="big">◇</div>还没有缝纫计划，点「新建计划」开始</div>'}
    </div>`;

  fillThumbs(container);
  container.querySelectorAll('.plan-row').forEach(row => {
    row.addEventListener('click', () => openPlan(esc(row.dataset.id), app));
  });
  container.querySelector('#filterStatus').addEventListener('change', e => { state.status = e.target.value; renderPlans(container, app); });
  container.querySelector('#filterStage').addEventListener('change', e => { state.stage = e.target.value; renderPlans(container, app); });
  container.querySelector('#btnReload').addEventListener('click', async () => {
    try { await store.load(true); toast('已从 GitHub 重新载入', 'ok'); }
    catch (e) { toast(e.message, 'error'); }
  });
  container.querySelector('#btnNew').addEventListener('click', () => openPlan(null, app));
}

/** patternId 可选：从纸样详情页一键创建计划 */
export function createPlanFor(patternId, app) {
  openPlan(null, app, patternId);
}

function patternOptions(selected) {
  const sorted = [...store.patterns].sort((a, b) => String(a['名称']).localeCompare(String(b['名称']), 'zh-CN'));
  return sorted.map(p => `<option value="${p.id}" ${Number(selected) === Number(p.id) ? 'selected' : ''}>${esc(p['名称'])} · ${esc(p['品牌'] || '')} (ID ${p.id})</option>`).join('');
}

export function openPlan(id, app, presetPatternId = null) {
  const isNew = !id;
  const plan = isNew
    ? {
        id: uid(), patternId: presetPatternId ?? null, title: '', startDate: '', dueDate: '',
        status: '待安排', stage: '待开始', materials: [{ text: '', done: false }], note: '',
        timeline: [], createdAt: nowISO(), updatedAt: nowISO(),
      }
    : store.plans.find(p => p.id === id);
  if (!plan) { toast('计划不存在', 'error'); return; }
  const p = patternOf(plan);

  const body = document.createElement('div');
  body.innerHTML = `
    <div class="form-grid">
      <div class="field full"><label>关联纸样 *（一个计划只选一个）</label>
        <input type="text" id="patternSearch" placeholder="输入关键词筛选纸样" style="margin-bottom:6px">
        <select id="patternSelect" ${isNew ? '' : 'disabled'}>${patternOptions(plan.patternId)}</select>
        <div class="hint" id="patternHint">${p ? `当前：${esc(p['名称'])} · ${esc(p['品牌'] || '')}` : '请选择纸样'}</div>
      </div>
      <div class="field full"><label>计划标题（可留空，默认用纸样名称）</label><input type="text" name="title" value="${esc(plan.title || '')}"></div>
      <div class="field"><label>开始日期</label><input type="date" name="startDate" value="${esc(plan.startDate || '')}"></div>
      <div class="field"><label>目标完成日期</label><input type="date" name="dueDate" value="${esc(plan.dueDate || '')}"></div>
      <div class="field"><label>状态</label><select name="status">${STATUSES().map(s => `<option ${s === plan.status ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
      <div class="field"><label>进度百分比（由阶段自动计算）</label><input type="text" id="percentDisplay" value="${Math.round(stageIndex(plan.stage) / Math.max(1, STAGES().length - 1) * 100)}%" disabled></div>
    </div>
    <div class="form-section">
      <h3>进度阶段</h3>
      <div class="stage-picker" id="stagePicker">
        ${STAGES().map(s => `<button type="button" class="stage-btn ${s === plan.stage ? 'active' : ''}" data-stage="${esc(s)}">${esc(s)}</button>`).join('')}
      </div>
    </div>
    <div class="form-section">
      <h3>材料准备</h3>
      <div id="materials"></div>
      <button type="button" class="btn small" id="btnAddMaterial">＋ 添加材料</button>
      <div class="hint" style="margin-top:6px;color:var(--muted)">勾选表示已备齐</div>
    </div>
    <div class="form-section">
      <h3>备注</h3>
      <textarea name="note">${esc(plan.note || '')}</textarea>
    </div>
    <div class="form-section">
      <h3>进度时间线</h3>
      <div class="timeline" id="timeline">
        ${(plan.timeline || []).length ? plan.timeline.map(t => `<div class="tl-item"><div>${esc(t.stage || '更新')}${t.note ? ' · ' + esc(t.note) : ''}</div><div class="time">${esc(fmtTime(t.at))}</div></div>`).join('') : '<div style="color:var(--muted);font-size:12px">暂无记录，切换阶段会自动记录</div>'}
      </div>
    </div>`;

  const foot = document.createElement('div');
  foot.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
  foot.innerHTML = `
    <button class="btn danger" id="btnDelete" style="margin-right:auto" ${isNew ? 'disabled' : ''}>删除计划</button>
    <button class="btn" id="btnCancel">取消</button>
    <button class="btn primary" id="btnSave">保存</button>`;

  openModal({ title: isNew ? '新建缝纫计划' : `缝纫计划 · ${planTitle(plan)}`, body, foot, wide: true });

  let stage = plan.stage || STAGES()[0];
  const materialsRoot = body.querySelector('#materials');

  function paintMaterials() {
    materialsRoot.innerHTML = '';
    const items = materialsRoot._items || [];
    items.forEach((m, i) => {
      const row = document.createElement('div');
      row.className = 'material-row' + (m.done ? ' done' : '');
      row.innerHTML = `
        <input type="checkbox" ${m.done ? 'checked' : ''} aria-label="已备齐">
        <input type="text" value="${esc(m.text)}" placeholder="材料名称/用量">
        <button type="button" class="btn icon small" title="删除">×</button>`;
      row.querySelector('input[type=checkbox]').addEventListener('change', e => { m.done = e.target.checked; paintMaterials(); });
      row.querySelector('input[type=text]').addEventListener('input', e => { m.text = e.target.value; });
      row.querySelector('button').addEventListener('click', () => { items.splice(i, 1); paintMaterials(); });
      materialsRoot.appendChild(row);
    });
  }
  materialsRoot._items = (plan.materials || []).map(m => ({ text: m.text || '', done: Boolean(m.done) }));
  paintMaterials();
  body.querySelector('#btnAddMaterial').addEventListener('click', () => {
    materialsRoot._items.push({ text: '', done: false });
    paintMaterials();
    materialsRoot.querySelector('input[type=text]:last-of-type')?.focus();
  });

  body.querySelectorAll('.stage-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      stage = btn.dataset.stage;
      body.querySelectorAll('.stage-btn').forEach(b => b.classList.toggle('active', b === btn));
      body.querySelector('#percentDisplay').value = `${Math.round(stageIndex(stage) / Math.max(1, STAGES().length - 1) * 100)}%`;
    });
  });

  const select = body.querySelector('#patternSelect');
  body.querySelector('#patternSearch').addEventListener('input', debounce(e => {
    const q = e.target.value.trim().toLowerCase();
    for (const opt of select.options) opt.hidden = Boolean(q) && !opt.textContent.toLowerCase().includes(q);
  }, 120));
  select.addEventListener('change', () => {
    const chosen = store.patterns.find(p => p.id === Number(select.value));
    body.querySelector('#patternHint').textContent = chosen ? `当前：${chosen['名称']} · ${chosen['品牌'] || ''}` : '请选择纸样';
  });

  foot.querySelector('#btnCancel').addEventListener('click', closeModal);
  foot.querySelector('#btnDelete').addEventListener('click', async () => {
    if (!confirmBox(`确定删除计划「${planTitle(plan)}」？`)) return;
    try {
      const idx = store.plans.findIndex(x => x.id === plan.id);
      if (idx >= 0) store.plans.splice(idx, 1);
      await store.save('plans', `删除缝纫计划：${planTitle(plan)}`);
      closeModal();
      toast('已删除计划', 'ok');
      app.rerender();
    } catch (err) { toast(err.message, 'error'); }
  });
  foot.querySelector('#btnSave').addEventListener('click', async () => {
    const patternId = Number(select.value);
    if (!patternId) { toast('请选择关联纸样', 'error'); return; }
    const title = body.querySelector('[name="title"]').value.trim();
    const status = body.querySelector('[name="status"]').value;
    const materials = materialsRoot._items.filter(m => m.text.trim()).map(m => ({ text: m.text.trim(), done: m.done }));
    const timeline = [...(plan.timeline || [])];
    if (stage !== plan.stage) timeline.push({ at: nowISO(), stage, note: '' });
    const next = {
      ...plan,
      patternId,
      title,
      startDate: body.querySelector('[name="startDate"]').value,
      dueDate: body.querySelector('[name="dueDate"]').value,
      status,
      stage,
      materials,
      note: body.querySelector('[name="note"]').value,
      timeline,
      updatedAt: nowISO(),
    };
    const btn = foot.querySelector('#btnSave');
    btn.disabled = true;
    try {
      if (isNew) store.plans.unshift(next);
      else {
        const idx = store.plans.findIndex(x => x.id === plan.id);
        store.plans[idx] = next;
      }
      await store.save('plans', `${isNew ? '新建' : '更新'}缝纫计划：${planTitle(next)}`);
      closeModal();
      toast('计划已保存', 'ok');
      app.rerender();
    } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
  });
}
