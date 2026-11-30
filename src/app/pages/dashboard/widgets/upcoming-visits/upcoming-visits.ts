import { Component, computed, ViewEncapsulation } from '@angular/core';
import { AppointmentsData, statusTone } from '../../../../shared/models/dashboard.model';
import { DashCard } from '../dash-card/dash-card';
import { DashWidget } from '../dash-widget';

/** Upcoming appointments: today's visits in time order as a timeline (time, person, treatment, status colour). */
@Component({
  selector: 'app-upcoming-visits',
  standalone: true,
  imports: [DashCard],
  templateUrl: './upcoming-visits.html',
  styleUrl: './upcoming-visits.scss',
  encapsulation: ViewEncapsulation.None,
})
export class UpcomingVisits extends DashWidget<AppointmentsData> {
  protected readonly key = 'appointments' as const;

  readonly rows = computed(() =>
    [...(this.data()?.today ?? [])]
      .sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99'))
      .slice(0, 5)
      .map(v => ({ ...v, tone: statusTone(v.status), what: v.treatment || v.category || v.type })),
  );
}
