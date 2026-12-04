import { h, esc } from './utils.js';

let current = null;

export function openModal({ title, body, foot, wide = false, onClose }) {
  closeModal();
  const mask = h(`
    <div class="modal-mask">
      <div class="modal ${wide ? 'wide' : ''}">
        <div class="modal-head">
          <h2>${esc(title)}</h2>
          <button class="close-x" type="button" aria-label="关闭">×</button>
        </div>
        <div class="modal-body"></div>
        ${foot ? '<div class="modal-foot"></div>' : ''}
      </div>
    </div>`);
  const bodyEl = mask.querySelector('.modal-body');
  if (typeof body === 'string') bodyEl.innerHTML = body;
  else if (body) bodyEl.appendChild(body);
  if (foot) {
    const footEl = mask.querySelector('.modal-foot');
    if (typeof foot === 'string') footEl.innerHTML = foot;
    else footEl.appendChild(foot);
  }
  mask.querySelector('.close-x').addEventListener('click', closeModal);
  mask.addEventListener('mousedown', e => { if (e.target === mask) closeModal(); });
  document.getElementById('modalRoot').appendChild(mask);
  current = { mask, onClose };
  document.body.style.overflow = 'hidden';
  return mask;
}

export function setModalFoot(node) {
  if (!current) return;
  const foot = current.mask.querySelector('.modal-foot');
  if (!foot) return;
  foot.innerHTML = '';
  if (typeof node === 'string') foot.innerHTML = node;
  else foot.appendChild(node);
}

export function closeModal() {
  if (!current) return;
  const { mask, onClose } = current;
  current = null;
  mask.remove();
  document.body.style.overflow = '';
  if (onClose) onClose();
}

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
