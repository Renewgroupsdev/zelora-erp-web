import { Component, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { smHm, smYmd } from './sm-format';

export interface SmScheduleValue { date: string; time: string; timezone: string }

/** Date, time and timezone picker used to schedule / reschedule a post. Past times are refused here and by the API. */
@Component({
  selector: 'app-social-media-schedule-dialog',
  standalone: true,
  imports: [FormsModule],
  styleUrl: './social-media.scss',
  styles: [`.dlg { position: fixed; inset: 0; display: grid; place-items: center; z-index: 1050; background: rgba(15, 23, 42, .4); padding: 16px; }
    .dlg-box { width: min(420px, 100%); padding: 18px; display: flex; flex-direction: column; gap: 12px; }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }`],
  template: `
    @if (open()) {
      <div class="dlg" (click)="close()" role="presentation">
        <div class="wa-card dlg-box" role="dialog" aria-modal="true" aria-labelledby="sm-sch-title" (click)="$event.stopPropagation()">
          <h3 id="sm-sch-title" style="margin: 0; font-size: 16px">{{ title() }}</h3>
          <div class="two">
            <label class="wa-field"><span>Date</span><input class="wa-input" type="date" [min]="today" [(ngModel)]="date"></label>
            <label class="wa-field"><span>Time</span><input class="wa-input" type="time" [(ngModel)]="time"></label>
          </div>
          <label class="wa-field"><span>Timezone</span>
            <select class="wa-input" [(ngModel)]="timezone">@for (z of zones; track z) { <option [value]="z">{{ z }}</option> }</select>
          </label>
          <small class="wa-muted">Facebook posts need at least {{ minMinutes() }} minutes' notice; Meta holds them and publishes them at the time. Instagram posts are published by this system at the time.</small>
          @if (problem()) { <span class="sm-error" role="alert">{{ problem() }}</span> }
          <div class="wa-actions" style="justify-content: flex-end">
            <button type="button" class="wa-btn" (click)="close()">Cancel</button>
            <button type="button" class="wa-btn primary" [disabled]="busy()" (click)="submit()"><i class="bi bi-clock"></i> {{ busy() ? 'Saving…' : 'Schedule' }}</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class SocialMediaScheduleDialog {
  readonly open = model(false);
  readonly busy = input(false);
  readonly title = input('Schedule post');
  readonly minMinutes = input(10);
  readonly defaultTimezone = input('Asia/Kolkata');
  readonly confirmed = output<SmScheduleValue>();
  readonly problem = signal<string | null>(null);
  readonly zones = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'UTC'];
  today = smYmd(new Date());
  date = '';
  time = '';
  timezone = 'Asia/Kolkata';

  /** Opens with a start value (an ISO moment) or one hour from now. */
  show(startIso?: string | null): void {
    this.timezone = this.defaultTimezone();
    const start = startIso && new Date(startIso) > new Date() ? new Date(startIso) : new Date(Date.now() + 3600_000);
    this.date = smYmd(start, this.timezone);
    this.time = smHm(start, this.timezone);
    this.today = smYmd(new Date(), this.timezone);
    this.problem.set(null);
    this.open.set(true);
  }

  close(): void { this.open.set(false); }

  submit(): void {
    if (!this.date || !/^\d{2}:\d{2}$/.test(this.time)) { this.problem.set('Choose a date and a time.'); return; }
    if (this.date < this.today) { this.problem.set('The date has already passed.'); return; }
    this.problem.set(null);
    this.confirmed.emit({ date: this.date, time: this.time, timezone: this.timezone });
  }
}
