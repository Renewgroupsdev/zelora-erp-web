import { Component, computed, output, ViewEncapsulation } from '@angular/core';
import { KpisData } from '../../../../shared/models/dashboard.model';
import { DashWidget } from '../dash-widget';

/** Bottom strip of the executive page: four standing figures, the time the data was last loaded, and a refresh button. */
@Component({
  selector: 'app-summary-bar',
  standalone: true,
  templateUrl: './summary-bar.html',
  styleUrl: './summary-bar.scss',
  encapsulation: ViewEncapsulation.None,
})
export class SummaryBar extends DashWidget<KpisData> {
  protected readonly key = 'kpis' as const;

  /** The page's refresh (reloads every widget). */
  readonly refresh = output<void>();

  readonly items = computed(() => {
    const k = this.data();
    if (!k) return [];
    const count = (v: number) => v.toLocaleString('en-IN');
    return [
      { label: 'Active customers', value: count(k.active_customers.value), icon: 'bi-person-heart', color: '#2563eb' },
      { label: 'New customers', value: count(k.new_customers.value), icon: 'bi-person-plus-fill', color: '#0ea5a4' },
      { label: 'Stock value', value: this.inrShort(k.stock_value.value), icon: 'bi-box-seam-fill', color: '#7b35e6' },
      { label: 'Conversion rate', value: (Number(k.conversion_rate.value) || 0) + '%', icon: 'bi-graph-up-arrow', color: '#ee6a17' },
    ];
  });

  /** Time of the latest load. */
  readonly updated = computed(() => {
    this.data();
    return new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  });
}
