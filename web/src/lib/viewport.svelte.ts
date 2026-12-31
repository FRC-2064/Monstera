import { phone } from '@frc2064/ui/viewport';

export { phone };

const KEYBOARD_THRESHOLD_PX = 140;

class KeyboardState {
  current = $state(false);
  private baselineHeight = 0;

  constructor() {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    const vk = (navigator as Navigator & {
      virtualKeyboard?: { overlaysContent?: boolean; boundingRect?: DOMRect };
    }).virtualKeyboard;

    this.baselineHeight = window.innerHeight;

    const update = () => {
      if (!phone.current) {
        this.current = false;
        return;
      }
      if (vk?.boundingRect && vk.boundingRect.height > 0) {
        this.current = true;
        return;
      }
      if (vv) {
        const currentVisual = Math.round(vv.height * vv.scale);
        const layoutHeight = Math.max(window.innerHeight, this.baselineHeight);
        if (Math.abs(currentVisual - window.innerHeight) <= 4) {
          this.baselineHeight = window.innerHeight;
          this.current = false;
          return;
        }
        const delta = layoutHeight - currentVisual;
        const active = document.activeElement;
        const isEditable =
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          (active instanceof HTMLElement && active.isContentEditable);
        this.current = isEditable && delta > KEYBOARD_THRESHOLD_PX;
      }
    };

    vv?.addEventListener('resize', update);
    window.addEventListener('resize', () => {
      if (!this.current) this.baselineHeight = window.innerHeight;
      update();
    });
    window.addEventListener('focusin', update);
    window.addEventListener('focusout', () => {
      setTimeout(update, 60);
    });
  }
}

export const keyboardOpen = new KeyboardState();
