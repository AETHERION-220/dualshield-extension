/**
 * The alert bubble shown next to a field with sensitive data (EF-04, EF-11).
 * Lives in a Shadow DOM so the host site's CSS cannot break it (and vice versa).
 */
import { CATEGORY_LABEL, type Finding } from '../rules/detectors';
import type { Engine } from '../ai/router';

const ENGINE_LABEL: Record<Engine, string> = {
  'on-device': '💻 On-device',
  cloud: '☁️ Cloud',
  'rules-only': '📏 Rules only',
};

const STYLE = `
  :host { all: initial; }
  .box {
    position: fixed; z-index: 2147483647; max-width: 320px;
    font: 13px/1.4 system-ui, -apple-system, 'Segoe UI', sans-serif;
    background: #fff; color: #1a1c20; border: 2px solid #b42318; border-radius: 10px;
    box-shadow: 0 6px 24px rgba(0,0,0,.25); padding: 10px 12px;
  }
  .title { font-weight: 700; margin: 0 0 4px; }
  ul { margin: 4px 0 8px; padding-left: 18px; }
  .engine { font-size: 12px; color: #5a606b; margin-bottom: 8px; }
  .row { display: flex; gap: 8px; }
  button { font: inherit; font-weight: 600; border-radius: 8px; padding: 6px 10px; cursor: pointer; }
  .mask { background: #b42318; color: #fff; border: 0; }
  .ignore { background: transparent; color: #1a1c20; border: 1px solid #8a909b; }
  button:focus-visible { outline: 3px solid #1a56db; outline-offset: 2px; }
`;

export interface WidgetActions {
  onMask: () => void;
  onIgnore: () => void;
}

export class AlertWidget {
  private host = document.createElement('dualshield-alert');
  private root = this.host.attachShadow({ mode: 'closed' });
  private box = document.createElement('div');

  constructor(private actions: WidgetActions) {
    const style = document.createElement('style');
    style.textContent = STYLE;
    this.box.className = 'box';
    this.box.setAttribute('role', 'alertdialog');
    this.box.setAttribute('aria-live', 'assertive');
    this.root.append(style, this.box);
  }

  show(anchor: Element, findings: Finding[], engine: Engine): void {
    // Group by category: "Card number ×2"
    const counts = new Map<string, number>();
    for (const f of findings) {
      const label = CATEGORY_LABEL[f.category];
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    const items = [...counts].map(([label, n]) => `<li>${label}${n > 1 ? ` ×${n}` : ''}</li>`).join('');

    this.box.innerHTML = `
      <p class="title">⚠️ Sensitive data detected</p>
      <ul>${items}</ul>
      <div class="engine">Checked by: ${ENGINE_LABEL[engine]} · nothing left your device</div>
      <div class="row">
        <button class="mask" type="button">Mask all</button>
        <button class="ignore" type="button">Ignore</button>
      </div>`;
    this.box.querySelector<HTMLButtonElement>('.mask')!.onclick = this.actions.onMask;
    this.box.querySelector<HTMLButtonElement>('.ignore')!.onclick = this.actions.onIgnore;

    if (!this.host.isConnected) document.documentElement.append(this.host);
    this.position(anchor);
  }

  /** Places the bubble just above the field's top-right corner. */
  private position(anchor: Element): void {
    const r = anchor.getBoundingClientRect();
    const width = 320;
    this.box.style.left = `${Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))}px`;
    const top = r.top - this.box.offsetHeight - 8;
    this.box.style.top = `${top > 8 ? top : r.bottom + 8}px`;
  }

  hide(): void {
    this.host.remove();
  }
}
