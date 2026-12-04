import { store } from './js/store.js';
import { renderPlans, openPlan } from './js/plans.js';
import { closeModal } from './js/modal.js';

const out = document.getElementById('results');
const lines = [];
const writes = [];
function ok(name, cond, extra = '') {
  lines.push(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`);
}
const tick = () => new Promise(r => setTimeout(r, 0));

store.patterns = [
  { id: 1, '名称': '测试纸样A', '品牌': '卫兰', '款式': '外套', '分类': ['女装'], '标签': [], '做过': false },
  { id: 2, '名称': '测试纸样B', '品牌': '川淇', '款式': '衬衫', '分类': ['童装'], '标签': [], '做过': false },
];
store.plans = [
  { id: 'p1', patternId: 1, startDate: '2026-12-03', dueDate: '2026-12-06', dateTBD: false, stage: '收尾', status: '进行中', materials: [{ text: '表布', done: true }, { text: '缝纫线', done: true }], note: '', timeline: [], updatedAt: '2026-12-01T00:00:00Z' },
  { id: 'p2', patternId: 2, startDate: '2026-12-05', dueDate: '2026-12-05', dateTBD: false, stage: '缝纫', status: '进行中', materials: [{ text: '拉链', done: false }], note: '', timeline: [], updatedAt: '2026-12-02T00:00:00Z' },
  { id: 'p3', patternId: 1, startDate: '', dueDate: '', dateTBD: true, stage: '未开始', status: '时间待定', materials: [], note: '', timeline: [], updatedAt: '' },
  { id: 'p5', patternId: 2, startDate: '2026-12-27', dueDate: '2026-12-30', dateTBD: false, stage: '裁布', status: '进行中', materials: [], note: '', timeline: [], updatedAt: '' },
];
store.config.options['分类'] = ['女装', '童装'];
store.api = {
  writeFile: async (path, text, message) => { writes.push({ path, text, message }); return 'stub-sha'; },
  readFile: async () => ({ content: '{}', sha: 'x' }),
};
store.offline = false;

const container = document.getElementById('main');
const app = { rerender: () => renderPlans(container, app) };

async function main() {
  renderPlans(container, app);

  const chips = [...container.querySelectorAll('#statusChips .filter-chip')].map(x => x.textContent);
  ok('状态仅四种', chips.join('/') === '全部/未启动/进行中/已完成/时间待定', chips.join('/'));
  const row1 = container.querySelector('.plan-row[data-id="p1"]');
  const row2 = container.querySelector('.plan-row[data-id="p2"]');
  ok('条件满足才显示归档按钮', !!row1.querySelector('[data-archive]') && !row2.querySelector('[data-archive]'));
  ok('步骤为四个工作步骤', row2.querySelectorAll('.step').length === 4,
    [...row2.querySelectorAll('.step')].map(x => x.textContent).join('/'));

  const long = container.querySelector('.plan-row[data-id="p1"] .progress-cell.long');
  const mainBox = container.querySelector('.plan-row[data-id="p1"] .plan-main');
  const rightGap = mainBox.getBoundingClientRect().right - long.getBoundingClientRect().right;
  ok('进度条延伸到栏位末尾', rightGap >= 0 && rightGap < 3, `gap=${rightGap.toFixed(1)}px`);

  const bars = [...container.querySelectorAll('.cal-task')];
  const p1bars = bars.filter(b => b.dataset.open === 'p1');
  ok('同月内任务为一条连续条', p1bars.length === 1, `segments=${p1bars.length}`);
  ok('连续条宽度覆盖四天', p1bars[0] && parseFloat(p1bars[0].style.width) > 50 && parseFloat(p1bars[0].style.width) < 65,
    p1bars[0]?.style.width || '');
  ok('起止端标记正确', p1bars[0]?.className.includes('start') && p1bars[0]?.className.includes('end'));
  const p5bars = bars.filter(b => b.dataset.open === 'p5');
  ok('跨周任务按周分段但不在每日切碎', p5bars.length === 2, `segments=${p5bars.length}`);
  ok('跨周首尾段标记正确', p5bars[0]?.className.includes('start') && !p5bars[0]?.className.includes('end')
    && p5bars[1]?.className.includes('end') && !p5bars[1]?.className.includes('start'));
  ok('时间待定不进日历', !bars.some(b => b.dataset.open === 'p3'));

  row2.querySelector('.step[data-stage="裁布"]')?.click();
  await tick();
  ok('点步骤即推进并置进行中', store.plans.find(p => p.id === 'p2').stage === '裁布'
    && store.plans.find(p => p.id === 'p2').status === '进行中');

  row1.querySelector('[data-archive]')?.click();
  await tick();
  const archived = store.plans.find(p => p.id === 'p1');
  ok('归档后状态已完成', archived.status === '已完成', archived.status);
  ok('归档同步纸样做过', store.patterns.find(p => p.id === 1)['做过'] === true);
  ok('归档同时保存两个数据文件', writes.some(w => w.path === 'patterns.json') && writes.some(w => w.path === 'plans.json'),
    writes.map(w => w.path).join(','));
  ok('归档后显示已归档标记', !!container.querySelector('.plan-row[data-id="p1"] .archived-tag')
    && !container.querySelector('.plan-row[data-id="p1"] .step'));
  ok('归档记录写入时间线', archived.timeline.some(t => t.stage === '归档'));

  openPlan(null, app, 1);
  document.querySelector('.modal [name="dateTBD"]').click();
  document.querySelector('.modal #btnSave')?.click();
  await tick();
  const fresh = store.plans[0];
  ok('新建默认未启动/勾选待定后为时间待定', fresh.status === '时间待定', fresh.status);
  closeModal();

  localStorage.setItem('patternstudio.cache', JSON.stringify({
    patterns: [], config: {}, plans: [{ id: 'legacy', patternId: 1, stage: '完成', status: '待安排', dateTBD: false, materials: [] }],
  }));
  store.restoreCache();
  const legacy = store.plans[0];
  ok('旧阶段完成迁移为收尾', legacy.stage === '收尾', legacy.stage);
  ok('旧状态迁移为进行中待归档', legacy.status === '进行中', legacy.status);

  out.textContent = lines.join('\n');
  document.documentElement.dataset.done = '1';
}
main().catch(e => { out.textContent = lines.join('\n') + '\nERROR ' + (e?.stack || e); document.documentElement.dataset.done = '1'; });
