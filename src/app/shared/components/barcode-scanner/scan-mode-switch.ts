import { Component, model } from '@angular/core';

export type EntryMode = 'manual' | 'scan';

/** Manual | Scan segmented switch shared by the purchase / stock forms:  <app-scan-mode-switch [(mode)]="mode" /> */
@Component({
  selector: 'app-scan-mode-switch',
  standalone: true,
  template: `
    <div class="mode-switch" role="tablist" aria-label="How to add products">
      <button type="button" role="tab" [class.active]="mode() === 'manual'" [attr.aria-selected]="mode() === 'manual'" (click)="mode.set('manual')"><i class="bi bi-list-check"></i> Manual</button>
      <button type="button" role="tab" [class.active]="mode() === 'scan'" [attr.aria-selected]="mode() === 'scan'" (click)="mode.set('scan')"><i class="bi bi-upc-scan"></i> Scan</button>
    </div>`,
  styles: [`
    :host { display: inline-block; }
    .mode-switch { display: inline-flex; padding: 3px; gap: 2px; border-radius: 10px; background: var(--app-surface-bg); border: 1px solid var(--border-soft); }
    button { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border: 0; border-radius: 8px; background: transparent; color: var(--text-muted); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; transition: background-color .2s, color .2s, box-shadow .2s; }
    button:hover:not(.active) { color: var(--primary-dark); }
    button:focus-visible { outline: 2px solid var(--primary); outline-offset: 1px; }
    button.active { background: var(--primary-dark, #0f4c3a); color: #fff; box-shadow: 0 2px 6px var(--primary-shadow); }
    @media (prefers-reduced-motion: reduce) { button { transition: none; } }
  `],
})
export class ScanModeSwitch {
  readonly mode = model<EntryMode>('manual');
}
