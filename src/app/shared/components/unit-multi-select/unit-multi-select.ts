import { CommonModule } from '@angular/common';
import { Component, ElementRef, HostListener, OnDestroy, computed, inject, input, model, signal } from '@angular/core';

export interface UnitMultiOption {
  id: number;
  label: string;
}

/**
 * Multi-select of branches (or franchises) with search and "Select all". `ids` is two-way bound; the first id is the
 * main unit. Opens upward when there is no room below (a dialog body would clip the list).
 */
@Component({
  selector: 'app-unit-multi-select',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './unit-multi-select.html',
  styleUrl: './unit-multi-select.scss',
})
export class UnitMultiSelect implements OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly options = input<UnitMultiOption[]>([]);
  readonly ids = model<number[]>([]);
  /** "branch" | "franchise" - used in the placeholder and messages. */
  readonly noun = input<'branch' | 'franchise'>('branch');
  readonly invalid = input(false);
  readonly inputId = input('unit-multi');

  readonly open = signal(false);
  readonly openUp = signal(false);
  /** Fixed position of the list (viewport coordinates), so no scrolling dialog body can clip it. */
  readonly panelStyle = signal<Record<string, string>>({});
  readonly search = signal('');
  readonly maxChips = 2;

  readonly selected = computed(() => this.ids().map(id => this.options().find(o => o.id === id)).filter((o): o is UnitMultiOption => !!o));
  readonly visible = computed(() => this.selected().slice(0, this.maxChips));
  readonly hiddenCount = computed(() => Math.max(0, this.selected().length - this.maxChips));
  readonly hiddenNames = computed(() => this.selected().slice(this.maxChips).map(o => o.label).join(', '));
  readonly filtered = computed(() => {
    const term = this.search().trim().toLowerCase();
    return term ? this.options().filter(o => o.label.toLowerCase().includes(term)) : this.options();
  });
  readonly allSelected = computed(() => this.filtered().length > 0 && this.filtered().every(o => this.ids().includes(o.id)));

  isSelected(id: number): boolean {
    return this.ids().includes(id);
  }

  toggle(id: number): void {
    this.ids.set(this.isSelected(id) ? this.ids().filter(i => i !== id) : [...this.ids(), id]);
  }

  remove(id: number): void {
    this.ids.set(this.ids().filter(i => i !== id));
  }

  toggleAll(): void {
    const listed = this.filtered().map(o => o.id);
    this.ids.set(this.allSelected()
      ? this.ids().filter(i => !listed.includes(i))
      : [...this.ids(), ...listed.filter(i => !this.ids().includes(i))]);
  }

  onSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  toggleOpen(): void {
    const next = !this.open();
    this.open.set(next);
    this.search.set('');
    if (next) {
      this.place();
      window.addEventListener('scroll', this.reposition, true);
      window.addEventListener('resize', this.reposition);
    } else {
      this.detach();
    }
  }

  private readonly reposition = (event?: Event): void => {
    // Scrolling inside the list itself must not move it.
    if (event?.target instanceof Element && event.target.closest('.unit-multi-panel')) return;
    this.place();
  };

  private detach(): void {
    window.removeEventListener('scroll', this.reposition, true);
    window.removeEventListener('resize', this.reposition);
  }

  ngOnDestroy(): void {
    this.detach();
  }

  private place(): void {
    const el = this.host.nativeElement;
    const trigger = el.querySelector('.unit-multi-trigger')?.getBoundingClientRect();
    if (!trigger) return;
    const margin = 8;
    const below = window.innerHeight - trigger.bottom - margin;
    const above = trigger.top - margin;
    const up = below < 260 && above > below;
    this.openUp.set(up);
    const room = Math.max(160, Math.min(340, (up ? above : below) - 4));
    this.panelStyle.set({
      position: 'fixed',
      left: `${trigger.left}px`,
      width: `${trigger.width}px`,
      maxHeight: `${room}px`,
      ...(up ? { bottom: `${window.innerHeight - trigger.top + 4}px`, top: 'auto' } : { top: `${trigger.bottom + 4}px`, bottom: 'auto' }),
    });
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) {
      this.open.set(false);
      this.detach();
    }
  }

  @HostListener('keydown.escape')
  onEscape(): void {
    this.open.set(false);
    this.detach();
  }
}
