import { Component, computed, ViewEncapsulation } from '@angular/core';
import { AppointmentsData, statusTone } from '../../../../shared/models/dashboard.model';
import { DashCard } from '../dash-card/dash-card';
import { DashWidget } from '../dash-widget';

/** Today's visits as a table: customer, treatment, time, doctor and a status badge. */
@Component({
  selector: 'app-visit-table',
  standalone: true,
  imports: [DashCard],
  templateUrl: './visit-table.html',
  styleUrl: './visit-table.scss',
  encapsulation: ViewEncapsulation.None,
})
export class VisitTable extends DashWidget<AppointmentsData> {
  protected readonly key = 'appointments' as const;

  readonly rows = computed(() =>
    [...(this.data()?.today ?? [])]
      .sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99'))
      .slice(0, 7)
      .map(v => ({ ...v, tone: statusTone(v.status), what: v.treatment || v.category || v.type })),
  );
}
