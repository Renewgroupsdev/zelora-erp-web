import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ToastService } from '../../../shared/common-services/toast.service';
import { WhatsAppApiService } from '../whatsapp-api.service';
import { AutoAnalytics, AutoFlowDetail, NODE_META } from './automation.models';

/**
 * One automation's results: totals as stat tiles, how far customers get (a single-series bar per step, with the step's
 * button clicks), delivery / read, payments and bookings, and journeys started per day (single-series columns with a
 * hover tooltip). Every chart also has its numbers written out, so nothing depends on colour or hover alone.
 */
@Component({
  selector: 'app-wa-automation-analytics',
  standalone: true,
  imports: [DatePipe, DecimalPipe, RouterLink],
  templateUrl: './wa-automation-analytics.html',
  styleUrl: './wa-automation-analytics.scss',
})
export class WaAutomationAnalytics implements OnInit {
  private readonly api = inject(WhatsAppApiService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);

  readonly META = NODE_META;
  readonly RANGES = [7, 30, 90];

  readonly flow = signal<AutoFlowDetail | null>(null);
  readonly data = signal<AutoAnalytics | null>(null);
  readonly days = signal(30);
  readonly loading = signal(true);
  readonly hover = signal<{ day: string; started: number; completed: number; x: number } | null>(null);
  readonly showTable = signal(false);

  private id = 0;

  /** Steps in funnel order: start first, then by how many reached them (the canvas order is spatial, not sequential). */
  readonly funnel = computed(() => {
    const d = this.data();
    if (!d) return [];
    const max = Math.max(1, ...d.steps.map(s => s.reached));
    return [...d.steps].sort((a, b) => Number(b.type === 'start') - Number(a.type === 'start') || b.reached - a.reached)
      .map(s => ({ ...s, pct: (s.reached / max) * 100, share: d.totals.started ? Math.round((s.reached / d.totals.started) * 100) : 0 }));
  });

  readonly dailyMax = computed(() => Math.max(1, ...(this.data()?.daily ?? []).map(d => d.started)));

  ngOnInit(): void {
    this.id = Number(this.route.snapshot.paramMap.get('id'));
    this.api.automation(this.id).subscribe({ next: f => this.flow.set(f) });
    this.load();
  }

  setDays(d: number): void {
    this.days.set(d);
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.api.automationAnalytics(this.id, this.days()).subscribe({
      next: d => { this.data.set(d); this.loading.set(false); },
      error: err => { this.loading.set(false); this.toast.error('Could not load the analytics', err?.error?.message); },
    });
  }

  rate(part: number, whole: number): number {
    return whole ? Math.round((part / whole) * 100) : 0;
  }

  onBar(d: { day: string; started: number; completed: number }, i: number, count: number): void {
    this.hover.set({ ...d, x: ((i + 0.5) / count) * 100 });
  }
}
