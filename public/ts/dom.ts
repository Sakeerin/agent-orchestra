/** dom.ts — ตัวช่วยเล็ก ๆ ที่ทุกหน้าใช้ร่วมกัน */

export function $<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`หา element ไม่เจอ: ${sel}`);
  return el;
}

export function $$<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(sel));
}

/** ตั้งข้อความแบบปลอดภัย — ไม่แตะ innerHTML เพื่อกันเนื้อหาจากโมเดลกลายเป็น markup */
export function setText(el: Element, text: string): void {
  el.textContent = text;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** ป้ายสถานะบนการ์ด */
export function setBadge(
  badge: HTMLElement,
  state: 'waiting' | 'working' | 'done' | 'error',
  label: string,
): void {
  badge.dataset['state'] = state;
  badge.innerHTML = '';
  badge.appendChild(el('i', 'dot'));
  badge.append(label);
}

export const secs = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;
