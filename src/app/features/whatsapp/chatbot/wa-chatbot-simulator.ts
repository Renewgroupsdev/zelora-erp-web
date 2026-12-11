import { Component, ElementRef, ViewChild, computed, input, output, signal, effect } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CbPreview, CbPreviewMessage } from './chatbot.models';

interface Bubble { side: 'in' | 'out'; message?: CbPreviewMessage; text?: string; at: string; }

/**
 * WhatsApp-style simulation of a chat bot flow: the starting template, then each quick-reply click or typed reply shows the
 * template it leads to. Answers are kept like the server keeps them (typed text, or the chosen button, saved as the
 * template's answer variable) and fill the "[city]" places of the server-rendered bodies. Nothing is sent to WhatsApp.
 */
@Component({
  selector: 'app-wa-chatbot-simulator',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="dialog-backdrop" (click)="closed.emit()"></div>
    <div class="sim" role="dialog" aria-modal="true" aria-label="Flow preview">
      <header class="bar">
        <button type="button" class="icon" (click)="closed.emit()" aria-label="Close preview"><i class="bi bi-arrow-left"></i></button>
        <span class="avatar" aria-hidden="true">{{ initials() }}</span>
        <div class="who"><strong>{{ preview().business_name }}</strong><small>Preview · nothing is sent</small></div>
        <button type="button" class="icon" (click)="restart()" title="Start again" aria-label="Start again"><i class="bi bi-arrow-counterclockwise"></i></button>
      </header>

      <div class="chat" #chat>
        @if (!preview().start_node_key) {
          <p class="sys">Choose the starting template to preview the conversation.</p>
        }
        @for (b of bubbles(); track $index) {
          @if (b.side === 'in' && b.message; as m) {
            <div class="msg in">
              <div class="bubble">
                @if (b.message.header; as h) {
                  @if (h.type === 'text') { <div class="h-text">{{ h.text }}</div> }
                  @else if (h.type === 'image') {
                    @if (h.link) { <img class="media" [src]="h.link" alt="Header image" /> } @else { <div class="media ph"><i class="bi bi-image"></i> Image</div> }
                  } @else if (h.type === 'video') {
                    @if (h.link) { <video class="media" [src]="h.link" controls muted></video> } @else { <div class="media ph"><i class="bi bi-play-circle"></i> Video</div> }
                  } @else if (h.type === 'document') {
                    <div class="media ph doc"><i class="bi bi-file-earmark-pdf"></i> {{ h.filename || 'Document' }}</div>
                  } @else if (h.type === 'location') { <div class="media ph"><i class="bi bi-geo-alt"></i> Location</div> }
                }
                <div class="body" [innerHTML]="format(body(b.message))"></div>
                @if (b.message.footer) { <div class="foot">{{ b.message.footer }}</div> }
                <span class="time">{{ b.at }}</span>
              </div>
              @if (b.message.buttons.length) {
                <div class="btns">
                  @for (btn of b.message.buttons; track btn.index) {
                    <button type="button" class="qbtn" [class.dead]="btn.type === 'QUICK_REPLY' && !btn.target_key" [disabled]="btn.type !== 'QUICK_REPLY'"
                      (click)="click(btn.text, btn.target_key, $index)" [title]="title(btn)">
                      <i class="bi" [class]="icon(btn.type)"></i> {{ btn.text }}
                    </button>
                  }
                </div>
              }
            </div>
          } @else {
            <div class="msg out"><div class="bubble">{{ b.text }}<span class="time">{{ b.at }} <i class="bi bi-check2-all"></i></span></div></div>
          }
        }
        @if (ended()) { <p class="sys">{{ ended() }}</p> }
      </div>

      @if (waitingForText(); as m) {
        <form class="reply" (submit)="$event.preventDefault(); type(m)">
          <input [(ngModel)]="draft" name="draft" maxlength="200" autocomplete="off"
            [placeholder]="m.answer_variable ? 'Type an answer (saved as {' + m.answer_variable + '})' : 'Type a reply'" aria-label="Customer's typed reply" />
          <button type="submit" [disabled]="!draft.trim()" aria-label="Send reply"><i class="bi bi-send-fill"></i></button>
        </form>
      }

      <footer class="foot-bar">
        @if (!preview().valid) {
          <span class="warn"><i class="bi bi-exclamation-triangle-fill"></i> {{ preview().errors.length }} problem(s) block activation</span>
        } @else {
          <span class="ok"><i class="bi bi-check-circle-fill"></i> Ready to activate</span>
        }
        <span class="steps">{{ preview().sequence.length }} template(s) reachable</span>
      </footer>
    </div>
  `,
  styles: [`
    :host { --wa-teal: #128c7e; --wa-deep: #075e54; }
    .dialog-backdrop { position: fixed; inset: 0; background: rgba(11, 20, 26, .55); z-index: 1000; }
    .sim { position: fixed; z-index: 1001; top: 50%; left: 50%; transform: translate(-50%, -50%); width: min(390px, calc(100vw - 24px));
      height: min(720px, calc(100vh - 32px)); display: flex; flex-direction: column; border-radius: 22px; overflow: hidden;
      background: #efeae2; box-shadow: 0 30px 80px -20px rgba(0, 0, 0, .55); border: 6px solid #111b21; }
    .bar { display: flex; align-items: center; gap: 10px; padding: 10px 10px; background: var(--wa-deep); color: #fff; }
    .icon { width: 34px; height: 34px; border: 0; border-radius: 50%; background: transparent; color: #fff; font-size: 17px; cursor: pointer;
      &:hover { background: rgba(255, 255, 255, .12); } &:focus-visible { outline: 2px solid #fff; } }
    .avatar { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: #25d366; color: #fff; font-weight: 800; font-size: 13px; flex: none; }
    .who { flex: 1; min-width: 0; display: flex; flex-direction: column; strong { font-size: 14.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } small { font-size: 11.5px; opacity: .8; } }
    .chat { flex: 1; overflow-y: auto; padding: 12px 10px; display: flex; flex-direction: column; gap: 8px;
      background-color: #efeae2; background-image: radial-gradient(rgba(0,0,0,.035) 1px, transparent 1px); background-size: 18px 18px; }
    .sys { align-self: center; margin: 4px 0; padding: 5px 10px; border-radius: 8px; background: #fff3c4; color: #54656f; font-size: 12px; text-align: center; max-width: 90%; }
    .msg { display: flex; flex-direction: column; max-width: 86%; gap: 3px; &.in { align-self: flex-start; } &.out { align-self: flex-end; } }
    .bubble { position: relative; padding: 6px 8px 18px; border-radius: 8px; background: #fff; color: #111b21; font-size: 13.5px; line-height: 1.4;
      box-shadow: 0 1px .5px rgba(11, 20, 26, .13); word-wrap: break-word; min-width: 80px; }
    .out .bubble { background: #d9fdd3; }
    .h-text { font-weight: 700; margin-bottom: 4px; }
    .media { display: block; width: 100%; max-height: 180px; object-fit: cover; border-radius: 6px; margin-bottom: 6px; }
    .ph { display: grid; place-items: center; height: 110px; background: #dfe5e7; color: #54656f; font-size: 13px; gap: 4px; grid-auto-flow: column; &.doc { height: 54px; justify-content: start; padding: 0 12px; } }
    .body { white-space: normal; ::ng-deep code { font-family: ui-monospace, monospace; font-size: 12px; } }
    .foot { margin-top: 4px; font-size: 12px; color: #667781; }
    .time { position: absolute; right: 8px; bottom: 3px; font-size: 10.5px; color: #667781; i { color: #53bdeb; } }
    .btns { display: flex; flex-direction: column; gap: 3px; }
    .qbtn { display: flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; border: 0; border-radius: 8px; background: #fff;
      color: #027eb5; font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer; box-shadow: 0 1px .5px rgba(11, 20, 26, .13);
      &:hover:not(:disabled) { background: #f5f6f6; } &:disabled { cursor: default; opacity: .75; }
      &.dead { color: #8696a0; } &:focus-visible { outline: 2px solid var(--wa-teal); } }
    .foot-bar { display: flex; justify-content: space-between; gap: 8px; padding: 8px 12px; background: #f0f2f5; font-size: 12px; color: #54656f; flex-wrap: wrap; }
    .warn { color: #b3261e; font-weight: 700; } .ok { color: var(--wa-teal); font-weight: 700; }
    .reply { display: flex; gap: 6px; padding: 6px 8px; background: #f0f2f5;
      input { flex: 1; min-width: 0; border: 0; border-radius: 20px; padding: 9px 14px; font: inherit; font-size: 13.5px; background: #fff; &:focus-visible { outline: 2px solid var(--wa-teal); } }
      button { width: 38px; height: 38px; border: 0; border-radius: 50%; background: var(--wa-teal); color: #fff; cursor: pointer; &:disabled { opacity: .5; cursor: default; } } }
  `],
})
export class WaChatbotSimulator {
  readonly preview = input.required<CbPreview>();
  readonly closed = output<void>();

  @ViewChild('chat') chat?: ElementRef<HTMLDivElement>;

  readonly bubbles = signal<Bubble[]>([]);
  readonly ended = signal<string | null>(null);
  /** The customer's answers so far ({city} -> "Madurai"). */
  readonly answers = signal<Record<string, string>>({});
  draft = '';

  /** The last template, when it takes a typed reply. */
  readonly waitingForText = computed(() => {
    const last = this.bubbles().at(-1);
    return last?.side === 'in' && last.message && this.takesText(last.message) ? last.message : null;
  });
  readonly initials = computed(() => (this.preview().business_name || 'B').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase());

  constructor() {
    effect(() => {
      this.preview();
      this.restart();
    });
  }

  restart(): void {
    const p = this.preview();
    const start = p.start_node_key ? p.messages[p.start_node_key] : null;
    this.answers.set({});
    this.draft = '';
    this.bubbles.set(start ? [{ side: 'in', message: start, at: this.now() }] : []);
    this.ended.set(start && !this.hasWayOn(start) ? 'The conversation ends here (no button leads to another template).' : null);
  }

  /** Clicking a button of an earlier message rewinds the chat to that message, so every button can be tried. */
  click(text: string, target: string | null, bubbleIndex: number): void {
    const variable = this.bubbles()[bubbleIndex]?.message?.answer_variable;
    if (variable) this.answers.update(a => ({ ...a, [variable]: text }));
    const next = target ? this.preview().messages[target] : null;
    this.bubbles.update(list => [...list.slice(0, bubbleIndex + 1), { side: 'out', text, at: this.now() }, ...(next ? [{ side: 'in' as const, message: next, at: this.now() }] : [])]);
    this.ended.set(!next ? `“${text}” has no next template: the conversation ends here.` : !this.hasWayOn(next) ? 'The conversation ends here (last template).' : null);
    setTimeout(() => this.chat?.nativeElement.scrollTo({ top: this.chat.nativeElement.scrollHeight, behavior: 'smooth' }));
  }

  /** The customer types a reply to the last template: saved as its variable, then its typed-reply connection runs. */
  type(m: CbPreviewMessage): void {
    const text = this.draft.trim().replace(/\s+/g, ' ');
    if (!text) return;
    this.draft = '';
    if (m.answer_variable) this.answers.update(a => ({ ...a, [m.answer_variable!]: text }));
    const next = m.text_target_key ? this.preview().messages[m.text_target_key] : null;
    this.bubbles.update(list => [...list, { side: 'out', text, at: this.now() }, ...(next ? [{ side: 'in' as const, message: next, at: this.now() }] : [])]);
    this.ended.set(!next ? (m.answer_variable ? 'The answer is saved; the conversation ends here.' : 'The conversation ends here.') : !this.hasWayOn(next) ? 'The conversation ends here (last template).' : null);
    setTimeout(() => this.chat?.nativeElement.scrollTo({ top: this.chat.nativeElement.scrollHeight, behavior: 'smooth' }));
  }

  /** The server rendered missing answers as "[city]": the answers given in this preview replace them. */
  body(m: CbPreviewMessage): string {
    const answers = this.answers();
    return (m.body || '').replace(/\[([a-z][a-z0-9_]{0,39})\]/g, (all, name) => answers[name] ?? all);
  }

  isLast(index: number): boolean {
    return index === this.bubbles().length - 1 && !this.ended();
  }

  icon(type: string): string {
    return type === 'URL' ? 'bi-box-arrow-up-right' : type === 'PHONE_NUMBER' ? 'bi-telephone-fill' : type === 'COPY_CODE' ? 'bi-copy' : 'bi-reply-fill';
  }

  title(b: { type: string; url: string | null; phone_number: string | null; target_key: string | null }): string {
    if (b.type === 'URL') return `Opens ${b.url ?? 'a website'}`;
    if (b.type === 'PHONE_NUMBER') return `Calls ${b.phone_number ?? ''}`;
    if (b.type !== 'QUICK_REPLY') return b.type;
    return b.target_key ? `Sends ${this.preview().messages[b.target_key]?.template?.name ?? 'the next template'}` : 'Leads nowhere (ends the conversation)';
  }

  /** WhatsApp formatting on escaped text. */
  format(text: string): string {
    const esc = (text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return esc.replace(/```([^`]+)```/g, '<code>$1</code>').replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>')
      .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?])/g, '$1<em>$2</em>').replace(/~([^~\n]+)~/g, '<s>$1</s>').replace(/\n/g, '<br>');
  }

  private hasWayOn(m: CbPreviewMessage): boolean {
    return m.buttons.some(b => b.type === 'QUICK_REPLY' && !!b.target_key) || this.takesText(m);
  }

  /** Same rule as the server: a typed-reply connection, or a saved answer on a template without quick replies. */
  private takesText(m: CbPreviewMessage): boolean {
    return !!m.text_target_key || (!!m.answer_variable && !m.buttons.some(b => b.type === 'QUICK_REPLY'));
  }

  private now(): string {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
}
