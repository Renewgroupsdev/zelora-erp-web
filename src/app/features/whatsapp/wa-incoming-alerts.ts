import { Component, inject } from '@angular/core';
import { WhatsAppUnreadService } from './whatsapp-unread.service';

/** "New WhatsApp message" pop-ups, bottom right of every page. Click opens the chat; they close by themselves. */
@Component({
  selector: 'app-wa-incoming-alerts',
  standalone: true,
  template: `
    <div class="wa-alerts" aria-live="polite">
      @for (a of unread.alerts(); track a.key) {
        <div class="wa-alert" role="button" tabindex="0" (click)="unread.openChat(a.conversationId)" (keydown.enter)="unread.openChat(a.conversationId)">
          <span class="wa-alert-avatar">{{ initial(a.name) }}<i class="bi bi-whatsapp"></i></span>
          <span class="wa-alert-body">
            <span class="wa-alert-top">
              <strong>{{ a.name }}</strong>
              @if (a.count) { <span class="wa-alert-count">{{ a.count > 99 ? '99+' : a.count }}</span> }
            </span>
            @if (a.number && a.number !== a.name) { <small>{{ a.number }}</small> }
            <span class="wa-alert-preview">{{ a.preview }}</span>
          </span>
          <button type="button" class="wa-alert-close" aria-label="Close" (click)="$event.stopPropagation(); unread.dismiss(a.key)"><i class="bi bi-x"></i></button>
        </div>
      }
    </div>
  `,
  styles: [`
    .wa-alerts { position: fixed; right: 20px; bottom: 20px; z-index: 2000; display: flex; flex-direction: column; gap: 10px; width: 340px; max-width: calc(100vw - 32px); pointer-events: none; }
    .wa-alert { pointer-events: auto; display: flex; align-items: flex-start; gap: 12px; padding: 12px 12px 12px 14px; background: #fff; border-radius: 12px;
      border-left: 4px solid #25d366; box-shadow: 0 10px 30px rgba(11, 20, 26, .18); cursor: pointer; animation: wa-in .22s ease-out; }
    .wa-alert:hover { background: #f5f6f6; }
    .wa-alert-avatar { position: relative; flex: none; width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; background: #00a884; color: #fff; font-weight: 600; font-size: 17px; }
    .wa-alert-avatar i { position: absolute; right: -3px; bottom: -3px; width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; background: #25d366; border: 2px solid #fff; font-size: 10px; }
    .wa-alert-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
    .wa-alert-top { display: flex; align-items: center; gap: 8px; }
    .wa-alert-top strong { flex: 1; min-width: 0; font-size: 14.5px; color: #111b21; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wa-alert-count { flex: none; min-width: 20px; height: 20px; padding: 0 6px; border-radius: 999px; display: grid; place-items: center; background: #25d366; color: #fff; font-size: 12px; font-weight: 600; }
    .wa-alert-body small { color: #667781; font-size: 12px; }
    .wa-alert-preview { color: #3b4a54; font-size: 13.5px; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    .wa-alert-close { flex: none; border: 0; background: transparent; color: #8696a0; font-size: 20px; line-height: 1; padding: 0; cursor: pointer; }
    .wa-alert-close:hover { color: #111b21; }
    @keyframes wa-in { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
  `],
})
export class WaIncomingAlerts {
  readonly unread = inject(WhatsAppUnreadService);

  initial(name: string): string {
    const letter = name.replace(/[^\p{L}]/gu, '').charAt(0);
    return letter ? letter.toUpperCase() : '#';
  }
}
