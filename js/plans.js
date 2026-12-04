import { store } from './store.js';
import { esc, fmtTime, toast, confirmBox, nowISO, uid, debounce } from './utils.js';
import { openModal, closeModal } from './modal.js';

const STAGES = () => store.config.fixed?.['计划阶段'] || ['待开始', '裁布', '缝纫', '熨烫清洗', '完成'];
const STATUSES = () => store.config.fixed?.['计划状态'] || ['待安排', '进行中', '已完成', '搁置', '放弃'];
const state = { status: '', category: '', month: '', day: '' };

function patternOf(plan) { return store.patterns.find(p => p.id === plan.patternId); }
function stageIndex(stage) {
  const i = STAGES().indexOf(stage);
  return i < 0 ? 0 : i;
}
function stagePct(plan) {
  return Math.round(stageIndex(plan.stage) / Math.max(1, STAGES().length - 1) * 100);
}
function planTitle(plan) { return patternOf(plan)?.['名称'] || '（纸样已删除）'; }
function materialStats(plan) {
  const items = plan.materials || [];
  const done = items.filter(m => m.done).length;
  return { done, total: items.length, pct: items.length ? Math.round(done / items.length * 100) : 0 };
}
function pad(n) { return String(n).padStart(2, '0'); }
function dateStr(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function normalizeDate(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
}
function planRange(plan) {
  if (plan.dateTBD) return null;
  const start = String(plan.startDate || '').trim();
  const end = String(plan.dueDate || '').trim();
  if (!start && !end) return null;
  return { start: start || end, end: end || start };
}

function monthKey() {
  if (state.month) return state.month;
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
function shiftMonth(key, delta) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
function daysInMonth(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

function ganttHtml(all) {
  const key = monthKey();
  const days = daysInMonth(key);
  const first = `${key}-01`;
  const last = `${key}-${pad(days)}`;
  const shown = all.filter(plan => {
    const r = planRange(plan);
    return r && r.start <= last && r.end >= first;
  }).sort((a, b) => stagePct(b) - stagePct(a));
  const tbd = all.filter(p => !planRange(p)).length;

  const rows = shown.map(plan => {
    const r = planRange(plan);
    const s = r.start < first ? first : r.start;
    const e = r.end > last ? last : r.end;
    const sd = Number(s.slice(8, 10));
    const ed = Number(e.slice(8, 10));
    const left = (sd - 1) / days * 100;
    const width = (ed - sd + 1) / days * 100;
    const cls = plan.status === '已完成' ? 'done' : plan.status === '待安排' ? 'idle' : '';
    return `<div class="gantt-row">
      <div class="gantt-name" title="${esc(planTitle(plan))}">${esc(planTitle(plan))}</div>
      <div class="gantt-track">
        <i class="gantt-bar ${cls}" style="left:${left}%;width:${width}%" data-gantt="${esc(plan.id)}" title="${esc(planTitle(plan))}｜${esc(s)} → ${esc(e)}｜${esc(plan.stage || '')}"></i>
      </div>
    </div>`;
  }).join('');

  const axis = [1, 5, 10, 15, 20, 25, days].map(d => `<span style="left:${(d - 1) / days * 100}%">${d}</span>`).join('');

  return `<div class="card gantt">
    <div class="gantt-head">
      <div class="gantt-nav">
        <button type="button" class="btn icon small" data-month="prev" title="上个月">‹</button>
        <strong>${key.slice(0, 4)}年${Number(key.slice(5))}月</strong>
        <button type="button" class="btn icon small" data-month="next" title="下个月">›</button>
        <button type="button" class="btn small" data-month="today">本月</button>
      </div>
      <span class="gantt-hint">本月 ${shown.length} 项 · 时间待定 ${tbd} 项</span>
    </div>
    ${shown.length ? `<div class="gantt-body">${rows}</div><div class="gantt-axis">${axis}</div>`
      : '<div class="gantt-empty">本月暂无安排</div>'}
  </div>`;
}

function renderRow(plan) {
  const p = patternOf(plan);
  const pct = stagePct(plan);
  const mats = materialStats(plan);
  const status = plan.status || '待安排';
  const badgeCls = status === '已完成' ? 'done' : status === '待安排' ? 'idle' : '';
  const timeText = plan.dateTBD
    ? '时间待定'
    : (plan.startDate || plan.dueDate ? `${plan.startDate || ''} → ${plan.dueDate || ''}` : '未设时间');
  const stages = STAGES();
  const idx = stageIndex(plan.stage);

  return `<article class="card plan-row" data-id="${esc(plan.id)}">
    <div class="plan-main">
      <div class="plan-top">
        <div class="plan-title">${esc(planTitle(plan))}${p ? ` <span class="sub">${esc(p['品牌'] || '')} · ${esc(p['款式'] || '')}</span>` : ''}</div>
        <div class="progress-inline" title="材料准备 ${mats.done}/${mats.total}；计划进度 ${esc(plan.stage || '待开始')}">
          <div class="progress-cell short"><div class="progress-track"><i style="width:${mats.pct}%"></i></div></div>
          <div class="progress-cell long"><div class="progress-track"><i style="width:${pct}%"></i></div></div>
        </div>
      </div>
      <div class="plan-meta">${esc(timeText)} · ${esc(status)} · 材料 ${mats.done}/${mats.total}</div>
      <div class="stage-stepper">
        ${stages.map((s, i) => `<button type="button" class="step ${i <= idx ? 'done' : ''} ${i === idx ? 'current' : ''}" data-stage="${esc(s)}" data-plan="${esc(plan.id)}" title="设为${esc(s)}">${esc(s)}</button>`).join('')}
      </div>
    </div>
    <div class="plan-right">
      <span class="badge ${badgeCls}">${esc(plan.stage || '待开始')}</span>
      <button type="button" class="btn small" data-edit="${esc(plan.id)}">编辑</button>
    </div>
  </article>`;
}

export function renderPlans(container, app) {
  const all = store.plans;
  const inDay = (plan) => {
    if (!state.day) return true;
    const r = planRange(plan);
    return Boolean(r && r.start <= state.day && r.end >= state.day);
  };
  const list = all.filter(p => {
    if (state.status && (p.status || '待安排') !== state.status) return false;
    if (state.category) {
      const cats = patternOf(p)?.['分类'] || [];
      if (!cats.includes(state.category)) return false;
    }
    return inDay(p);
  }).sort((a, b) => {
    const d = stagePct(b) - stagePct(a);
    return d || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });
  const doing = all.filter(p => p.status === '进行中').length;
  const done = all.filter(p => p.status === '已完成').length;
  const tbd = all.filter(p => p.dateTBD).length;
  const categories = store.config.options?.['分类'] || [];

  container.innerHTML = `
    <div class="page-head">
      <div><h1>计划</h1><p>从数据库详情创建；记录时间、材料与进度</p></div>
    </div>
    ${ganttHtml(all)}
    <div class="stats">
      <div class="card stat"><div class="num">${all.length}</div><div class="label">全部计划</div><div class="bar"><i style="width:${all.length ? 100 : 0}%"></i></div></div>
      <div class="card stat"><div class="num">${doing}</div><div class="label">进行中</div><div class="bar"><i style="width:${all.length ? doing / all.length * 100 : 0}%"></i></div></div>
      <div class="card stat"><div class="num">${done}</div><div class="label">已完成</div><div class="bar"><i style="width:${all.length ? done / all.length * 100 : 0}%"></i></div></div>
      <div class="card stat"><div class="num">${tbd}</div><div class="label">时间待定</div><div class="bar"><i style="width:${all.length ? tbd / all.length * 100 : 0}%"></i></div></div>
    </div>
    <div class="card toolbar">
      <div class="filter-chips" id="statusChips">
        <button type="button" class="filter-chip ${state.status === '' ? 'active' : ''}" data-status="">全部</button>
        ${STATUSES().map(s => `<button type="button" class="filter-chip ${state.status === s ? 'active' : ''}" data-status="${esc(s)}">${esc(s)}</button>`).join('')}
      </div>
      <select id="filterCategory" title="分类">
        <option value="">分类：全部</option>
        ${categories.map(c => `<option value="${esc(c)}" ${state.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
      </select>
      ${state.day ? `<button type="button" class="btn small" id="clearDay">日期 ${esc(state.day)} ×</button>` : ''}
      <span class="count">显示 ${list.length} / ${all.length}</span>
    </div>
    <div class="plan-list" id="planList">
      ${list.length ? list.map(renderRow).join('') : '<div class="card empty"><div class="big">◇</div>还没有计划。到数据库打开任意纸样，点「创建计划」</div>'}
    </div>`;

  container.querySelectorAll('[data-month]').forEach(btn => {
    btn.addEventListener('click', () => {
      const op = btn.dataset.month;
      state.month = op === 'today' ? '' : shiftMonth(monthKey(), op === 'prev' ? -1 : 1);
      state.day = '';
      renderPlans(container, app);
    });
  });
  container.querySelectorAll('[data-gantt]').forEach(bar => {
    bar.addEventListener('click', () => openPlan(bar.dataset.gantt, app));
  });
  container.querySelectorAll('[data-status]').forEach(btn => {
    btn.addEventListener('click', () => { state.status = btn.dataset.status || ''; renderPlans(container, app); });
  });
  container.querySelector('#filterCategory').addEventListener('change', e => { state.category = e.target.value; renderPlans(container, app); });
  container.querySelector('#clearDay')?.addEventListener('click', () => { state.day = ''; renderPlans(container, app); });
  container.querySelectorAll('[data-edit]').forEach(btn => {
    btn.addEventListener('click', () => openPlan(btn.dataset.edit, app));
  });
  container.querySelectorAll('[data-stage]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const plan = store.plans.find(p => p.id === btn.dataset.plan);
      const nextStage = btn.dataset.stage;
      if (!plan || plan.stage === nextStage) return;
      if (!store.canWrite) { toast('当前只读，请先在配置页连接令牌', 'error'); return; }
      const before = [...(plan.timeline || [])];
      const oldStage = plan.stage;
      plan.timeline = [...before, { at: nowISO(), stage: nextStage, note: '' }];
      plan.stage = nextStage;
      plan.updatedAt = nowISO();
      renderPlans(container, app);
      try {
        await store.save('plans', `更新进度：${planTitle(plan)} → ${nextStage}`);
        toast('进度已更新', 'ok');
      } catch (err) {
        plan.stage = oldStage;
        plan.timeline = before;
        toast(err.message, 'error');
        renderPlans(container, app);
      }
    });
  });
}

export function createPlanFor(patternId, app) { openPlan(null, app, patternId); }

function patternOptions(selected) {
  const sorted = [...store.patterns].sort((a, b) => String(a['名称']).localeCompare(String(b['名称']), 'zh-CN'));
  return sorted.map(p => `<option value="${p.id}" ${Number(selected) === Number(p.id) ? 'selected' : ''}>${esc(p['名称'])} · ${esc(p['品牌'] || '')}</option>`).join('');
}

export function openPlan(id, app, presetPatternId = null) {
  const isNew = !id;
  const locked = isNew && presetPatternId !== null;
  const plan = isNew
    ? {
        id: uid(), patternId: presetPatternId ?? null, startDate: '', dueDate: '',
        dateTBD: false, status: '待安排', stage: '待开始', materials: [], note: '',
        timeline: [], createdAt: nowISO(), updatedAt: nowISO(),
      }
    : store.plans.find(p => p.id === id);
  if (!plan) { toast('计划不存在', 'error'); return; }
  const p = patternOf(plan);

  const body = document.createElement('div');
  body.innerHTML = `
    <div class="form-grid">
      <div class="field full"><label>关联纸样${locked ? '（已从数据库带入，不可更改）' : ' *（一个计划只选一个）'}</label>
        <input type="text" id="patternSearch" placeholder="输入关键词筛选纸样" class="${locked ? 'hidden' : ''}">
        <select id="patternSelect" ${locked ? 'disabled' : ''}>${patternOptions(plan.patternId)}</select>
        <div class="hint">${p ? `当前：${esc(p['名称'])} · ${esc(p['品牌'] || '')}` : '请选择纸样'}</div>
      </div>
      <div class="field full"><label>时间安排</label>
        <label style="display:flex;align-items:center;gap:7px;font-weight:400">
          <input type="checkbox" name="dateTBD" ${plan.dateTBD ? 'checked' : ''} style="width:16px;height:16px;accent-color:var(--accent)">
          时间待定（适合很久以后再做的纸样，不填具体日期）
        </label>
        <div class="date-presets" id="datePresets">
          <button type="button" data-preset="today">今天</button>
          <button type="button" data-preset="week">一周后</button>
          <button type="button" data-preset="month">一个月后</button>
          <button type="button" data-preset="clear">清空</button>
        </div>
      </div>
      <div class="field" id="dateFields"><label>开始日期</label><input type="text" name="startDate" placeholder="2026-12-20" value="${esc(plan.startDate || '')}"></div>
      <div class="field" id="dateFields2"><label>目标完成日期</label><input type="text" name="dueDate" placeholder="2026-12-27" value="${esc(plan.dueDate || '')}"></div>
      <div class="field"><label>状态</label><select name="status">${STATUSES().map(s => `<option ${s === plan.status ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
    </div>
    <div class="form-section">
      <h3>进度阶段</h3>
      <div class="stage-picker" id="stagePicker">
        ${STAGES().map(s => `<button type="button" class="stage-btn ${s === plan.stage ? 'active' : ''}" data-stage="${esc(s)}">${esc(s)}</button>`).join('')}
      </div>
    </div>
    <div class="form-section">
      <h3>材料准备</h3>
      <div class="progress-label" style="margin-bottom:7px"><span>备齐进度</span><span id="matSummary"></span></div>
      <div class="progress-track" style="margin-bottom:10px"><i id="matBar" style="width:0%"></i></div>
      <div id="materials"></div>
      <button type="button" class="btn small" id="btnAddMaterial">＋ 添加材料</button>
      <div class="hint" style="margin-top:6px;color:var(--muted)">勾选表示已备齐；进度条会实时跟随勾选变化</div>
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

  openModal({ title: isNew ? `新建计划 · ${p?.['名称'] || ''}` : `计划 · ${planTitle(plan)}`, body, foot, wide: true });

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
    const doneCount = items.filter(x => x.done).length;
    body.querySelector('#matSummary').textContent = `已备齐 ${doneCount} / ${items.length}`;
    body.querySelector('#matBar').style.width = `${items.length ? Math.round(doneCount / items.length * 100) : 0}%`;
  }
  materialsRoot._items = (plan.materials || []).map(m => ({ text: m.text || '', done: Boolean(m.done) }));
  paintMaterials();
  body.querySelector('#btnAddMaterial').addEventListener('click', () => {
    materialsRoot._items.push({ text: '', done: false });
    paintMaterials();
    const rows = materialsRoot.querySelectorAll('input[type=text]');
    rows[rows.length - 1]?.focus();
  });
  body.querySelectorAll('#stagePicker .stage-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      stage = btn.dataset.stage;
      body.querySelectorAll('#stagePicker .stage-btn').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  const select = body.querySelector('#patternSelect');
  const tbdBox = body.querySelector('[name="dateTBD"]');
  const startInput = body.querySelector('[name="startDate"]');
  const dueInput = body.querySelector('[name="dueDate"]');
  function paintDates() {
    const hidden = tbdBox.checked;
    body.querySelector('#dateFields').classList.toggle('hidden', hidden);
    body.querySelector('#dateFields2').classList.toggle('hidden', hidden);
    body.querySelector('#datePresets').classList.toggle('hidden', hidden);
  }
  tbdBox.addEventListener('change', paintDates);
  paintDates();
  body.querySelectorAll('[data-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      const today = new Date();
      if (btn.dataset.preset === 'clear') {
        startInput.value = ''; dueInput.value = '';
      } else if (btn.dataset.preset === 'today') {
        startInput.value = dateStr(today); dueInput.value = dateStr(today);
      } else {
        const end = new Date(today);
        if (btn.dataset.preset === 'week') end.setDate(end.getDate() + 7);
        else end.setMonth(end.getMonth() + 1);
        startInput.value = dateStr(today); dueInput.value = dateStr(end);
      }
    });
  });

  body.querySelector('#patternSearch').addEventListener('input', debounce(e => {
    const q = e.target.value.trim().toLowerCase();
    for (const opt of select.options) opt.hidden = Boolean(q) && !opt.textContent.toLowerCase().includes(q);
  }, 120));

  foot.querySelector('#btnCancel').addEventListener('click', closeModal);
  foot.querySelector('#btnDelete').addEventListener('click', async () => {
    if (!confirmBox(`确定删除计划「${planTitle(plan)}」？`)) return;
    try {
      const idx = store.plans.findIndex(x => x.id === plan.id);
      if (idx >= 0) store.plans.splice(idx, 1);
      await store.save('plans', `删除计划：${planTitle(plan)}`);
      closeModal();
      toast('已删除计划', 'ok');
      app.rerender();
    } catch (err) { toast(err.message, 'error'); }
  });
  foot.querySelector('#btnSave').addEventListener('click', async () => {
    const patternId = Number(select.value);
    if (!patternId) { toast('请选择关联纸样', 'error'); return; }
    const dateTBD = tbdBox.checked;
    const startDate = dateTBD ? '' : normalizeDate(startInput.value);
    const dueDate = dateTBD ? '' : normalizeDate(dueInput.value);
    if (startDate === null || dueDate === null) { toast('日期格式请写成年-月-日，例如 2026-12-20', 'error'); return; }
    const materials = materialsRoot._items.filter(m => m.text.trim()).map(m => ({ text: m.text.trim(), done: m.done }));
    const timeline = [...(plan.timeline || [])];
    if (stage !== plan.stage) timeline.push({ at: nowISO(), stage, note: '' });
    const next = {
      ...plan,
      patternId,
      startDate,
      dueDate,
      dateTBD,
      status: body.querySelector('[name="status"]').value,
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
      await store.save('plans', `${isNew ? '新建' : '更新'}计划：${planTitle(next)}`);
      closeModal();
      toast('计划已保存', 'ok');
      app.rerender();
    } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
  });
}
