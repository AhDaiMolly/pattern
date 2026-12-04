import { store } from './store.js';
import { renderPatterns } from './patterns.js';
import { renderPlans, createPlanFor } from './plans.js';
import { renderSettings } from './settings.js';
import { closeModal } from './modal.js';

const main = document.getElementById('main');
const banner = document.getElementById('banner');
const sync = document.getElementById('syncState');

function route() {
  const name = location.hash.replace(/^#/, '');
  return ['patterns', 'plans', 'settings'].includes(name) ? name : 'patterns';
}

const app = {
  rerender() { render(); },
  go(name) { location.hash = `#${name}`; },
  createPlanFromPattern(patternId) {
    closeModal();
    this.go('plans');
    setTimeout(() => createPlanFor(patternId, app), 60);
  },
};

function paintStatus() {
  const map = {
    ready: ['ok', '已同步'],
    loading: ['loading', '同步中'],
    error: ['error', '离线'],
    'need-token': ['', '未连接'],
    idle: ['', '未连接'],
  };
  const [cls, text] = map[store.status] || ['', '未连接'];
  sync.className = `sync ${cls}`;
  sync.querySelector('.sync-text').textContent = text;
  sync.title = store.error || '数据存于 GitHub 私有仓库';

  banner.className = 'banner';
  if (store.status === 'need-token') {
    banner.innerHTML = '尚未配置访问令牌。数据保存在私有数据仓，需要先到 <a href="#settings">配置与设置 → 仓库与令牌</a> 填入令牌才能读取和编辑。';
  } else if (store.status === 'error') {
    banner.classList.add('error');
    banner.innerHTML = `读取失败：${store.error || '未知错误'}。当前显示本地缓存（只读）。请到 <a href="#settings">配置与设置</a> 检查令牌与仓库权限。`;
  } else {
    banner.classList.add('hidden');
  }
}

function render() {
  const name = route();
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.route === name));
  paintStatus();
  main.innerHTML = '<div class="loading"><span class="spinner"></span> 正在渲染页面…</div>';
  if (name === 'patterns') renderPatterns(main, app);
  else if (name === 'plans') renderPlans(main, app);
  else renderSettings(main, app);
}

let lastStatus = null;
store.subscribe(() => {
  paintStatus();
  if (store.status !== 'loading' && store.status !== lastStatus) {
    lastStatus = store.status;
    render();
  }
});
window.addEventListener('hashchange', render);

if (!location.hash) location.hash = '#patterns';
render();
store.load().catch(err => {
  banner.className = 'banner error';
  banner.textContent = `初始化失败：${err.message}`;
});
