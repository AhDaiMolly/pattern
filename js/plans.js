import { store } from './store.js';
import { esc, fmtTime, toast, confirmBox, nowISO, uid, debounce } from './utils.js';
import { openModal, closeModal } from './modal.js';

const STAGES = () => store.config.fixed?.['计划阶段'] || ['未开始', '裁布', '缝纫', '熨烫清洗', '收尾'];
const STATUSES = () => store.config.fixed?.['计划状态'] || ['进行中', '已完成', '时间待定'];
const state = { status: '进行中', category: '', month: '', day: '', openTags: new Set() };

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
function isArchived(plan) { return plan.status === '已完成'; }
function canArchive(plan) {
  const mats = materialStats(plan);
  return !isArchived(plan) && stageIndex(plan.stage) === STAGES().length - 1 && mats.done === mats.total;
}
function deriveStatus(plan, _stage, dateTBD) {
  if (isArchived(plan)) return '已完成';
  const hasDate = !dateTBD && Boolean(String(plan.startDate || '').trim() || String(plan.dueDate || '').trim());
  return hasDate ? '进行中' : '时间待定';
}
// 归档询问：是否同时更新纸样标签与评分。标签选项来自配置「标签」，勾选后替换原标签；评分点星设定或清除。
// 返回 null=取消；{update:false}=跳过；{update:true,tags,score}=更新。
function askArchiveDetails(plan, pattern) {
  return new Promise(resolve => {
    const options = store.config.options?.['标签'] || [];
    const current = Array.isArray(pattern?.['标签']) ? pattern['标签'] : [];
    const rawScore = pattern?.['评分'];
    const curScore = rawScore === undefined || rawScore === null || rawScore === '' ? '' : Number(rawScore);
    const scoreText = curScore === '' ? '—（未评分）' : `${'★'.repeat(curScore)}${'☆'.repeat(5 - curScore)}（${curScore} 星）`;
    const body = document.createElement('div');
    body.innerHTML = `
      <div class="hint" style="margin-bottom:14px;color:var(--muted)">
        归档后纸样「${esc(planTitle(plan))}」会标记为「做过」。可同时更新纸样标签与评分：标签勾选后<strong>替换</strong>原有标签，评分点星设定，不点则保持当前。
      </div>
      <div class="field" style="margin-bottom:14px">
        <label>纸样标签</label>
        <div class="hint" style="margin-bottom:6px">当前标签：${current.length ? esc(current.join('、')) : '无'}</div>
        ${options.length
          ? `<div class="multi-select" id="archiveTagPicker">${options.map(t => `<label><input type="checkbox" name="archiveTag" value="${esc(t)}">${esc(t)}</label>`).join('')}</div>`
          : '<div class="hint" style="color:var(--muted)">配置中暂无标签选项，可到「配置与设置」添加。</div>'}
      </div>
      <div class="field">
        <label>纸样评分</label>
        <div class="hint" style="margin-bottom:4px">当前评分：${esc(scoreText)}</div>
        <div class="star-picker" data-score="${curScore}">
          <button type="button" class="star-btn" data-score="1" title="1 星">★</button>
          <button type="button" class="star-btn" data-score="2" title="2 星">★</button>
          <button type="button" class="star-btn" data-score="3" title="3 星">★</button>
          <button type="button" class="star-btn" data-score="4" title="4 星">★</button>
          <button type="button" class="star-btn" data-score="5" title="5 星">★</button>
          <button type="button" class="star-clear" title="清除评分">清除</button>
        </div>
      </div>`;
    const foot = document.createElement('div');
    foot.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
    foot.innerHTML = `
      <button class="btn" id="btnArchCancel">取消</button>
      <button class="btn" id="btnArchSkip">跳过，只归档</button>
      <button class="btn primary" id="btnArchApply">归档并更新</button>`;
    body.querySelectorAll('[name="archiveTag"]').forEach(box => {
      box.addEventListener('change', () => box.closest('label').classList.toggle('checked', box.checked));
    });
    const starPicker = body.querySelector('.star-picker');
    const paintStars = score => {
      starPicker.dataset.score = score === '' ? '' : String(score);
      starPicker.querySelectorAll('.star-btn').forEach(btn => {
        btn.classList.toggle('on', score !== '' && Number(btn.dataset.score) <= score);
      });
    };
    paintStars(curScore);
    starPicker.querySelectorAll('.star-btn').forEach(btn => {
      btn.addEventListener('click', () => paintStars(Number(btn.dataset.score)));
    });
    starPicker.querySelector('.star-clear').addEventListener('click', () => paintStars(''));
    let result = null;
    const finish = val => { result = val; closeModal(); };
    foot.querySelector('#btnArchCancel').addEventListener('click', () => finish(null));
    foot.querySelector('#btnArchSkip').addEventListener('click', () => finish({ update: false }));
    foot.querySelector('#btnArchApply').addEventListener('click', () => finish({
      update: true,
      tags: [...body.querySelectorAll('[name="archiveTag"]:checked')].map(x => x.value),
      score: starPicker.dataset.score === '' ? null : Number(starPicker.dataset.score),
    }));
    openModal({ title: `完成归档 · ${planTitle(plan)}`, body, foot, onClose: () => resolve(result) });
  });
}
function pad(n) { return String(n).padStart(2, '0'); }
function nextDay(s) {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d + 1);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}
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
function dateToIdx(dateStr, firstDow) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return firstDow + Math.round((new Date(y, m - 1, d) - new Date(y, m - 1, 1)) / 86400000);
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

function calendarHtml(all) {
  const key = monthKey();
  const [y, m] = key.split('-').map(Number);
  const days = daysInMonth(key);
  const dayKey = d => `${key}-${pad(d)}`;
  const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7;

  const cells = [];
  for (let i = 0; i < firstDow; i++) cells.push('<div class="cal-cell blank"></div>');
  for (let d = 1; d <= days; d++) {
    cells.push(`<div class="cal-cell ${state.day === dayKey(d) ? 'selected' : ''}" data-day="${dayKey(d)}"><div class="cal-daynum">${d}</div></div>`);
  }

  const segments = [];
  const laneEnds = [];
  const sorted = [...all].filter(p => planRange(p)).sort((a, b) => {
    const ra = planRange(a), rb = planRange(b);
    return ra.start.localeCompare(rb.start) || stagePct(b) - stagePct(a);
  });
  // 为时间窗相邻/重叠的任务分配不同颜色；已完成统一用浅绿色。
  const PALETTE_SIZE = 6;
  const colorOf = new Map();
  const placed = [];
  for (const plan of sorted) {
    const r = planRange(plan);
    const forbidden = new Set();
    for (const q of placed) {
      if (r.start <= nextDay(q.end) && nextDay(r.end) >= q.start) forbidden.add(q.color);
    }
    let color = 0;
    while (color < PALETTE_SIZE && forbidden.has(color)) color++;
    if (color >= PALETTE_SIZE) color = placed.length % PALETTE_SIZE;
    colorOf.set(plan.id, color);
    placed.push({ start: r.start, end: r.end, color });
  }
  for (const plan of sorted) {
    const r = planRange(plan);
    if (r.end < dayKey(1) || r.start > dayKey(days)) continue;
    const from = r.start < dayKey(1) ? dayKey(1) : r.start;
    const to = r.end > dayKey(days) ? dayKey(days) : r.end;
    const firstIdx = dateToIdx(from, firstDow);
    const lastIdx = dateToIdx(to, firstDow);
    let lane = laneEnds.findIndex(end => end < firstIdx);
    if (lane < 0) {
      if (laneEnds.length < 2) { lane = laneEnds.length; laneEnds.push(lastIdx); }
      else {
        lane = laneEnds.indexOf(Math.min(...laneEnds));
        laneEnds[lane] = lastIdx;
      }
    } else laneEnds[lane] = lastIdx;

    const status = plan.status || '时间待定';
    const cls = status === '已完成' ? ' done' : ` c${(colorOf.get(plan.id) ?? 0) + 1}`;
    for (let w = Math.floor(firstIdx / 7); w <= Math.floor(lastIdx / 7); w++) {
      const s = Math.max(firstIdx, w * 7);
      const e = Math.min(lastIdx, w * 7 + 6);
      const col = s % 7;
      const span = e - s + 1;
      const edge = (s === firstIdx ? ' start' : '') + (e === lastIdx ? ' end' : '');
      const active = Boolean(state.day && r.start <= state.day && r.end >= state.day);
      segments.push({ plan, w, lane, col, span, cls, edge, active, from: s === firstIdx ? from : '', to: e === lastIdx ? to : '' });
    }
  }
  const bars = segments.map(x => {
    const left = x.col / 7 * 100;
    const width = x.span / 7 * 100;
    const title = `${planTitle(x.plan)}｜${x.from || ''}${x.from && x.to ? ' → ' : ''}${x.to || ''}｜${x.plan.stage || ''}`;
    // 跨周拆成多行色条，只有起始周显示名称，后续周保持纯色条以免重复。
    const label = x.from ? esc(planTitle(x.plan)) : '';
    return `<span class="cal-task${x.cls}${x.edge}${x.active ? ' active' : ''}" style="left:${left}%;width:${width}%;top:calc(${x.w} * var(--cal-cell-h) + var(--cal-bar-top) + ${x.lane * 16}px)" data-open="${esc(x.plan.id)}" title="${esc(title)}">${label}</span>`;
  }).join('');

  const dow = ['一', '二', '三', '四', '五', '六', '日'].map(x => `<span>${x}</span>`).join('');
  const shown = new Set(segments.map(x => x.plan.id)).size;
  const tbd = all.filter(p => !planRange(p)).length;
  return `<div class="card calendar">
    <div class="cal-head">
      <div class="gantt-nav">
        <button type="button" class="btn icon small" data-month="prev" title="上个月">‹</button>
        <strong>${key.slice(0, 4)}年${Number(key.slice(5))}月</strong>
        <button type="button" class="btn icon small" data-month="next" title="下个月">›</button>
        <button type="button" class="btn small" data-month="today">本月</button>
      </div>
      <span class="cal-hint">本月 ${shown} 项 · 时间待定 ${tbd} 项 · 点日期筛选左侧列表（按日期时忽略状态筛选）</span>
    </div>
    <div class="cal-grid"><div class="cal-dow">${dow}</div><div class="cal-cells">${cells.join('')}<div class="cal-bars">${bars}</div></div></div>
  </div>`;
}

function renderRow(plan) {
  const p = patternOf(plan);
  const pct = stagePct(plan);
  const mats = materialStats(plan);
  const status = plan.status || '时间待定';
  const badgeCls = status === '已完成' ? 'done' : status === '时间待定' ? 'idle' : '';
  const timeText = plan.dateTBD
    ? '时间待定'
    : (plan.startDate || plan.dueDate ? `${plan.startDate || ''} → ${plan.dueDate || ''}` : '未设时间');
  const archived = isArchived(plan);
  const steps = STAGES().slice(1);
  const idx = stageIndex(plan.stage);

  return `<article class="card plan-row ${archived ? 'archived' : ''}" data-id="${esc(plan.id)}">
    <div class="plan-main">
      <div class="plan-top">
        <div class="plan-title">${esc(planTitle(plan))}${p ? ` <span class="sub">${esc(p['品牌'] || '')} · ${esc(p['款式'] || '')}</span>` : ''}</div>
        <div class="progress-inline" title="材料准备 ${mats.done}/${mats.total}；计划进度 ${esc(plan.stage || '未开始')}">
          <div class="progress-cell short"><div class="progress-track"><i style="width:${mats.pct}%"></i></div></div>
          <div class="progress-cell long"><div class="progress-track"><i style="width:${pct}%"></i></div></div>
        </div>
      </div>
      <div class="plan-meta">${esc(timeText)} · ${esc(status)} · 材料 ${mats.done}/${mats.total}${(plan.tags || []).length ? ' · ' + esc(plan.tags.join('、')) : ''}${archived ? ' · 点此查看详情' : ' · 点此编辑'}</div>
      ${(plan.materials || []).length ? `<div class="mat-stepper">${plan.materials.map((m, i) => `<button type="button" class="mat-step ${m.done ? 'done' : ''} ${archived ? 'readonly' : ''}" data-mat="${i}" data-plan="${esc(plan.id)}" title="${m.done ? '点击取消备齐' : '点击标记已备齐'}">${m.done ? '✓ ' : ''}${esc(m.text || '未命名材料')}</button>`).join('')}</div>` : ''}
      <div class="stage-stepper">
        ${archived ? '<span class="archived-tag">已归档 · 纸样已标记做过</span>' : steps.map((s, i) => {
          const done = i + 1 <= idx;
          return `<button type="button" class="step ${done ? 'done' : ''}" data-stage="${esc(s)}" data-plan="${esc(plan.id)}" title="${done ? '已完成 · 点击可调整阶段' : '设为' + esc(s)}">${done ? '✓ ' : ''}${esc(s)}</button>`;
        }).join('')}
        ${!archived && canArchive(plan) ? `<button type="button" class="archive-btn" data-archive="${esc(plan.id)}">完成归档</button>` : ''}
      </div>
    </div>
    <div class="plan-right"><span class="badge ${badgeCls}">${esc(status)}</span></div>
  </article>`;
}

// 时间待定视图：按计划标签分组折叠，同标签收拢；无标签归入「未分组」。
function renderGroupedList(list) {
  const tagOrder = store.config.options?.['计划标签'] || [];
  const groups = new Map();
  for (const tag of tagOrder) groups.set(tag, []);
  const untagged = [];
  for (const plan of list) {
    const tags = Array.isArray(plan.tags) ? plan.tags : [];
    if (!tags.length) { untagged.push(plan); continue; }
    for (const tag of tags) {
      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag).push(plan);
    }
  }
  const order = [...tagOrder, ...[...groups.keys()].filter(t => !tagOrder.includes(t))];
  const sections = [];
  for (const tag of order) {
    const rows = groups.get(tag) || [];
    if (!rows.length) continue;
    const open = state.openTags.has(tag);
    sections.push(`<section class="plan-group" data-tag="${esc(tag)}">
      <button type="button" class="group-head ${open ? 'open' : ''}" data-group-tag="${esc(tag)}">
        <span class="group-caret">${open ? '▾' : '▸'}</span>
        <span class="group-name">${esc(tag)}</span>
        <span class="group-count">${rows.length} 项</span>
      </button>
      <div class="group-body ${open ? '' : 'hidden'}">${rows.map(renderRow).join('')}</div>
    </section>`);
  }
  if (untagged.length) {
    const open = state.openTags.has('__none__');
    sections.push(`<section class="plan-group" data-tag="__none__">
      <button type="button" class="group-head ${open ? 'open' : ''}" data-group-tag="__none__">
        <span class="group-caret">${open ? '▾' : '▸'}</span>
        <span class="group-name">未分组</span>
        <span class="group-count">${untagged.length} 项</span>
      </button>
      <div class="group-body ${open ? '' : 'hidden'}">${untagged.map(renderRow).join('')}</div>
    </section>`);
  }
  return sections.join('');
}

export function renderPlans(container, app) {
  const all = store.plans;
  const inDay = (plan) => {
    if (!state.day) return true;
    const r = planRange(plan);
    return Boolean(r && r.start <= state.day && r.end >= state.day);
  };
  const matchesFilter = (p) => {
    if (state.status && !state.day && (p.status || '时间待定') !== state.status) return false;
    if (state.category) {
      const cats = patternOf(p)?.['分类'] || [];
      if (!cats.includes(state.category)) return false;
    }
    return true;
  };
  const list = all.filter(p => matchesFilter(p) && inDay(p)).sort((a, b) => {
    const d = stagePct(b) - stagePct(a);
    if (d) return d;
    // 进度相同：排期早的在前；时间待定（无日期）排最后；再以更新时间兜底。
    const ta = planRange(a)?.start || '';
    const tb = planRange(b)?.start || '';
    if (ta !== tb) {
      if (!ta) return 1;
      if (!tb) return -1;
      return ta.localeCompare(tb);
    }
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });
  // 甘特图跟随同一组筛选条件（状态、分类），但不受日期点选收窄，保持整月概览。
  const ganttPlans = all.filter(matchesFilter);
  const categories = store.config.options?.['分类'] || [];

  container.innerHTML = `
    <div class="page-head">
      <div><h1>计划</h1><p>从数据库详情创建；点步骤即可更新进度，材料与步骤齐备后可归档</p></div>
      <div class="head-actions"><span class="count">显示 ${list.length} / ${all.length}</span></div>
    </div>
    <div class="overview">
      <div class="plan-pane">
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
        </div>
        <div class="plan-list" id="planList">
          ${list.length
            ? (state.status === '时间待定' && !state.day ? renderGroupedList(list) : list.map(renderRow).join(''))
            : `<div class="card empty"><div class="big">◇</div>${state.status === '进行中' && !state.day && all.length ? '当前没有进行中的计划。点上方「全部」可查看其他状态。' : '还没有符合条件的计划。到数据库打开任意纸样，点「创建计划」'}</div>`}
        </div>
      </div>
      ${calendarHtml(ganttPlans)}
    </div>`;

  container.querySelectorAll('[data-month]').forEach(btn => {
    btn.addEventListener('click', () => {
      const op = btn.dataset.month;
      state.month = op === 'today' ? '' : shiftMonth(monthKey(), op === 'prev' ? -1 : 1);
      state.day = '';
      renderPlans(container, app);
    });
  });
  container.querySelectorAll('[data-open]').forEach(bar => {
    bar.addEventListener('click', e => { e.stopPropagation(); openPlan(bar.dataset.open, app); });
  });
  container.querySelectorAll('[data-day]').forEach(cell => {
    cell.addEventListener('click', () => {
      state.day = state.day === cell.dataset.day ? '' : cell.dataset.day;
      renderPlans(container, app);
    });
  });
  container.querySelectorAll('[data-status]').forEach(btn => {
    btn.addEventListener('click', () => { state.status = btn.dataset.status || ''; renderPlans(container, app); });
  });
  container.querySelectorAll('[data-group-tag]').forEach(head => {
    head.addEventListener('click', () => {
      const tag = head.dataset.groupTag;
      if (state.openTags.has(tag)) state.openTags.delete(tag); else state.openTags.add(tag);
      renderPlans(container, app);
    });
  });
  container.querySelector('#filterCategory').addEventListener('change', e => { state.category = e.target.value; renderPlans(container, app); });
  container.querySelector('#clearDay')?.addEventListener('click', () => { state.day = ''; renderPlans(container, app); });
  container.querySelectorAll('.plan-row').forEach(row => {
    row.addEventListener('click', e => {
      if (e.target.closest('button')) return;
      openPlan(row.dataset.id, app);
    });
  });
  container.querySelectorAll('[data-mat]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const plan = store.plans.find(p => p.id === btn.dataset.plan);
      if (!plan) return;
      if (isArchived(plan)) { toast('已归档计划请点开查看详情', 'error'); return; }
      if (!store.canWrite) { toast('当前只读，请先在配置页连接令牌', 'error'); return; }
      const idx = Number(btn.dataset.mat);
      const mat = (plan.materials || [])[idx];
      if (!mat) return;
      const before = mat.done;
      mat.done = !before;
      plan.updatedAt = nowISO();
      renderPlans(container, app);
      try {
        await store.save('plans', `材料准备：${planTitle(plan)} · ${mat.text || '未命名材料'} → ${mat.done ? '已备齐' : '未备齐'}`);
        toast(mat.done ? '已标记备齐' : '已取消备齐', 'ok');
      } catch (err) {
        mat.done = before;
        toast(err.message, 'error');
        renderPlans(container, app);
      }
    });
  });
  container.querySelectorAll('[data-stage]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const plan = store.plans.find(p => p.id === btn.dataset.plan);
      const nextStage = btn.dataset.stage;
      if (!plan || plan.stage === nextStage) return;
      if (isArchived(plan)) { toast('已归档计划请点开查看详情', 'error'); return; }
      if (!store.canWrite) { toast('当前只读，请先在配置页连接令牌', 'error'); return; }
      const before = [...(plan.timeline || [])];
      const oldStage = plan.stage;
      const oldStatus = plan.status;
      plan.timeline = [...before, { at: nowISO(), stage: nextStage, note: '' }];
      plan.stage = nextStage;
      plan.status = deriveStatus(plan, nextStage, plan.dateTBD);
      plan.updatedAt = nowISO();
      renderPlans(container, app);
      try {
        await store.save('plans', `更新进度：${planTitle(plan)} → ${nextStage}`);
        toast('进度已更新', 'ok');
      } catch (err) {
        plan.stage = oldStage;
        plan.status = oldStatus;
        plan.timeline = before;
        toast(err.message, 'error');
        renderPlans(container, app);
      }
    });
  });
  container.querySelectorAll('[data-archive]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const plan = store.plans.find(p => p.id === btn.dataset.archive);
      if (!plan || !canArchive(plan)) return;
      if (!store.canWrite) { toast('当前只读，请先在配置页连接令牌', 'error'); return; }
      const pattern = patternOf(plan);
      const choice = pattern ? await askArchiveDetails(plan, pattern) : { update: false };
      if (!choice) return;
      const patternBefore = pattern ? { 做过: pattern['做过'], 标签: pattern['标签'], 评分: pattern['评分'] } : null;
      const statusBefore = plan.status;
      const timelineBefore = [...(plan.timeline || [])];
      plan.timeline = [...timelineBefore, { at: nowISO(), stage: '归档', note: '材料齐备，步骤全部完成' }];
      plan.status = '已完成';
      plan.updatedAt = nowISO();
      let changeNote = '';
      if (pattern) {
        pattern['做过'] = true;
        if (choice.update) {
          const oldTags = Array.isArray(patternBefore.标签) ? patternBefore.标签 : [];
          const oldScore = patternBefore.评分 === undefined || patternBefore.评分 === null || patternBefore.评分 === '' ? null : Number(patternBefore.评分);
          pattern['标签'] = [...choice.tags];
          pattern['评分'] = choice.score;
          if (JSON.stringify(choice.tags) !== JSON.stringify(oldTags)) changeNote += `，标签替换为「${choice.tags.join('、') || '空'}」`;
          if (choice.score !== oldScore) changeNote += `，评分设为${choice.score === null ? '未评分' : choice.score + ' 星'}`;
        }
      }
      renderPlans(container, app);
      try {
        if (pattern) await store.save('patterns', `归档计划：${planTitle(plan)}，标记纸样做过${changeNote}`);
        await store.save('plans', `归档计划：${planTitle(plan)}`);
        toast(`已归档，纸样已标记为做过${changeNote}`, 'ok');
      } catch (err) {
        plan.status = statusBefore;
        plan.timeline = timelineBefore;
        if (pattern) { pattern['做过'] = patternBefore.做过; pattern['标签'] = patternBefore.标签; pattern['评分'] = patternBefore.评分; }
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
        dateTBD: false, status: '时间待定', stage: '未开始', materials: [], note: '', tags: [],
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
          时间待定（没有明确时间，暂时不排期）
        </label>
        <div class="hint">状态由时间安排决定：填了具体日期即为进行中（进度从 0% 开始），勾选时间待定则暂不排期；归档后为已完成</div>
      </div>
      <div class="field dp-field" id="dateFields"><label>开始日期</label>
        <div class="dp-control"><input type="text" name="startDate" class="dp-input" value="${esc(plan.startDate || '')}" placeholder="YYYY-MM-DD 或点日历选择" autocomplete="off"><button type="button" class="dp-trigger" title="打开日历">▦</button></div>
        <div class="dp-pop" hidden></div>
      </div>
      <div class="field dp-field" id="dateFields2"><label>目标完成日期</label>
        <div class="dp-control"><input type="text" name="dueDate" class="dp-input" value="${esc(plan.dueDate || '')}" placeholder="YYYY-MM-DD 或点日历选择" autocomplete="off"><button type="button" class="dp-trigger" title="打开日历">▦</button></div>
        <div class="dp-pop" hidden></div>
      </div>
      <div class="field full"><label>计划标签（时间待定时按标签分组收拢，便于挑选后改期）</label>
        <div class="multi-select" data-multi="tags">${(store.config.options?.['计划标签'] || []).map(t => {
          const checked = (plan.tags || []).includes(t) ? 'checked' : '';
          return `<label class="${checked ? 'checked' : ''}"><input type="checkbox" name="tags" value="${esc(t)}" ${checked}>${esc(t)}</label>`;
        }).join('') || '<span style="color:var(--muted);font-size:12px">暂无计划标签，请到「配置与设置 → 选项配置 → 计划标签」添加</span>'}</div>
      </div>
    </div>
    <div class="form-section">
      <h3>进度步骤</h3>
      <div class="stage-picker" id="stagePicker">
        ${STAGES().map(s => `<button type="button" class="stage-btn ${s === plan.stage ? 'active' : ''}" data-stage="${esc(s)}">${esc(s)}</button>`).join('')}
      </div>
      <div class="hint" style="margin-top:6px;color:var(--muted)">材料可与步骤并行准备；步骤全部完成且材料全部勾选后，回到列表点「完成归档」</div>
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
        ${(plan.timeline || []).length ? plan.timeline.map(t => `<div class="tl-item"><div>${esc(t.stage || '更新')}${t.note ? ' · ' + esc(t.note) : ''}</div><div class="time">${esc(fmtTime(t.at))}</div></div>`).join('') : '<div style="color:var(--muted);font-size:12px">暂无记录，切换步骤会自动记录</div>'}
      </div>
    </div>`;

  const foot = document.createElement('div');
  foot.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
  foot.innerHTML = `
    <button class="btn danger" id="btnDelete" style="margin-right:auto" ${isNew ? 'disabled' : ''}>删除计划</button>
    <button class="btn" id="btnCancel">取消</button>
    <button class="btn primary" id="btnSave">保存</button>`;

  openModal({
    title: isNew ? `新建计划 · ${p?.['名称'] || ''}` : `计划 · ${planTitle(plan)}`,
    body, foot, wide: true,
    onClose: () => { document.removeEventListener('mousedown', onDocDown); document.removeEventListener('scroll', closeAllPickers, true); },
  });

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
  body.querySelectorAll('[data-multi="tags"] input').forEach(box => {
    box.addEventListener('change', () => box.closest('label').classList.toggle('checked', box.checked));
  });

  const select = body.querySelector('#patternSelect');
  const tbdBox = body.querySelector('[name="dateTBD"]');

  // 计算被其它计划占用的日期集合（含起止，排除当前正在编辑的计划；时间待定的不占用）
  function occupiedDates() {
    const set = new Set();
    for (const other of store.plans) {
      if (other.id === plan.id || other.dateTBD) continue;
      const s = String(other.startDate || '').trim();
      const e = String(other.dueDate || '').trim();
      if (!s && !e) continue;
      const from = s || e, to = e || s;
      const a = new Date(`${from}T00:00:00`), b = new Date(`${to}T00:00:00`);
      if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || a > b) continue;
      const cur = new Date(a);
      let guard = 0;
      while (cur <= b && guard++ < 3660) {
        set.add(`${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`);
        cur.setDate(cur.getDate() + 1);
      }
    }
    return set;
  }

  const occupied = occupiedDates();

  // 在日期输入框上挂自定义月历：浅灰填充占用日期；点击选日；仍可手动输入。
  const pickers = [];
  const WD = ['日', '一', '二', '三', '四', '五', '六'];
  function closeAllPickers() { pickers.forEach(p => { p.pop.hidden = true; }); }

  function attachPicker(field) {
    const input = field.querySelector('.dp-input');
    const pop = field.querySelector('.dp-pop');
    const initial = normalizeDate(input.value) || '';
    const todayD = new Date();
    let vy = initial ? Number(initial.slice(0, 4)) : todayD.getFullYear();
    let vm = initial ? Number(initial.slice(5, 7)) - 1 : todayD.getMonth();
    let suppressFocusOpen = false;

    function draw() {
      const days = new Date(vy, vm + 1, 0).getDate();
      const lead = new Date(vy, vm, 1).getDay();
      const cur = normalizeDate(input.value) || '';
      const cells = [];
      WD.forEach(w => cells.push(`<span class="oc-wd">${w}</span>`));
      for (let i = 0; i < lead; i++) cells.push('<span></span>');
      for (let d = 1; d <= days; d++) {
        const iso = `${vy}-${String(vm + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const busy = occupied.has(iso);
        const sel = iso === cur;
        const cls = ['oc-day', busy ? 'busy' : '', sel ? 'sel' : ''].filter(Boolean).join(' ');
        cells.push(`<button type="button" class="${cls}" data-date="${iso}" title="${busy ? '该日已有其它计划占用（仅提示，可并行保存）' : iso}">${d}</button>`);
      }
      pop.innerHTML = `
        <div class="oc-head">
          <button type="button" class="oc-nav" data-delta="-1" aria-label="上个月">‹</button>
          <span>${vy} 年 ${vm + 1} 月</span>
          <button type="button" class="oc-nav" data-delta="1" aria-label="下个月">›</button>
        </div>
        <div class="oc-grid">${cells.join('')}</div>
        <div class="oc-legend"><i class="oc-swatch"></i>浅灰＝已有其它计划占用 · 仍可点选（允许并行）</div>`;
      pop.querySelectorAll('.oc-nav').forEach(btn => btn.addEventListener('click', e => {
        e.preventDefault(); e.stopPropagation();
        const nd = new Date(vy, vm + Number(btn.dataset.delta), 1);
        vy = nd.getFullYear(); vm = nd.getMonth(); draw();
      }));
      pop.querySelectorAll('[data-date]').forEach(cell => cell.addEventListener('mousedown', e => {
        e.preventDefault(); e.stopPropagation();
        input.value = cell.dataset.date;
        pop.hidden = true;
        suppressFocusOpen = true;
        input.focus();
        setTimeout(() => { suppressFocusOpen = false; }, 0);
      }));
    }
    function open() {
      closeAllPickers();
      const cur = normalizeDate(input.value) || '';
      if (cur) { vy = Number(cur.slice(0, 4)); vm = Number(cur.slice(5, 7)) - 1; }
      draw();
      pop.hidden = false;
    }
    input.addEventListener('focus', () => { if (!suppressFocusOpen) open(); });
    input.addEventListener('click', () => { if (!suppressFocusOpen) open(); });
    field.querySelector('.dp-trigger').addEventListener('click', e => {
      e.stopPropagation();
      if (pop.hidden) open(); else pop.hidden = true;
    });
    pickers.push({ pop });
  }
  attachPicker(body.querySelector('#dateFields'));
  attachPicker(body.querySelector('#dateFields2'));

  function onDocDown(e) {
    if (!pickers.some(p => p.pop.contains(e.target) || p.pop.parentElement.contains(e.target))) closeAllPickers();
  }
  document.addEventListener('mousedown', onDocDown);
  document.addEventListener('scroll', closeAllPickers, true);

  function paintDates() {
    const hidden = tbdBox.checked;
    body.querySelector('#dateFields').classList.toggle('hidden', hidden);
    body.querySelector('#dateFields2').classList.toggle('hidden', hidden);
    if (hidden) closeAllPickers();
  }
  tbdBox.addEventListener('change', paintDates);
  paintDates();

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
    const startDate = dateTBD ? '' : normalizeDate(body.querySelector('[name="startDate"]').value);
    const dueDate = dateTBD ? '' : normalizeDate(body.querySelector('[name="dueDate"]').value);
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
      status: deriveStatus(plan, stage, dateTBD),
      stage,
      materials,
      tags: [...body.querySelectorAll('[name="tags"]:checked')].map(x => x.value),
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
