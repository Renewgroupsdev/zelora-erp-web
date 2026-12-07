import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../core/auth/auth.service';
import { ApiDataService } from '../../../core/http/api.service';

export interface AiConfig {
  configured: boolean;
  assistant_name: string;
  provider: string;
  models: string[];
  default_model: string;
  suggestions: string[];
  limits: { max_files: number; max_image_kb: number; max_document_kb: number; document_extensions: string[] };
}
export interface AiChat { id: number; title: string; model: string; last_message_at: string | null; preview: string | null; }
export interface AiAttachment { kind: 'image' | 'document'; name: string; mime: string; size: number; }
export interface AiMessage {
  id: number; role: 'user' | 'assistant'; content: string | null; status: 'done' | 'stopped' | 'failed';
  error: string | null; model: string | null; attachments: AiAttachment[]; created_at: string | null;
}
/** What the streaming endpoint sends. */
export type AiEvent =
  | { type: 'user_message'; message: AiMessage }
  | { type: 'delta'; text: string }
  | { type: 'done'; message: AiMessage; chat: AiChat }
  | { type: 'error'; message: AiMessage; chat: AiChat };

/**
 * AI Assistant calls (our Laravel API only: the provider key never reaches the browser). Sending streams the answer as
 * Server-Sent Events over fetch; unsubscribing from the returned Observable is the "Stop generating" button.
 */
@Injectable({ providedIn: 'root' })
export class WaAiApiService {
  private readonly api = inject(ApiDataService);
  private readonly auth = inject(AuthService);
  private readonly base = 'whatsapp/ai';

  config(): Observable<AiConfig> { return (this.api.GET(`${this.base}/config`) as Observable<any>).pipe(map(r => r.data)); }

  chats(search = ''): Observable<AiChat[]> {
    return (this.api.GET(`${this.base}/chats${search ? '?search=' + encodeURIComponent(search) : ''}`) as Observable<any>).pipe(map(r => r.data));
  }

  createChat(model?: string): Observable<AiChat> { return (this.api.POST(`${this.base}/chats`, model ? { model } : {}) as Observable<any>).pipe(map(r => r.data)); }
  updateChat(id: number, body: { title?: string; model?: string }): Observable<AiChat> { return (this.api.PUT(`${this.base}/chats/${id}`, body) as Observable<any>).pipe(map(r => r.data)); }
  deleteChat(id: number): Observable<unknown> { return this.api.Delete(`${this.base}/chats/${id}`, {}) as Observable<any>; }
  clearChat(id: number): Observable<AiChat> { return (this.api.Delete(`${this.base}/chats/${id}/messages`, {}) as Observable<any>).pipe(map(r => r.data)); }
  messages(id: number): Observable<AiMessage[]> { return (this.api.GET(`${this.base}/chats/${id}/messages?limit=200`) as Observable<any>).pipe(map(r => r.data)); }

  /** One-shot help for the customer chat composer. */
  assist(body: { task: 'reply' | 'rewrite' | 'translate' | 'summarize' | 'followup'; text?: string; language?: string; tone?: string; whatsapp_conversation_id?: number | null }): Observable<string> {
    return (this.api.POST(`${this.base}/assist`, body) as Observable<any>).pipe(map(r => r.data.text as string));
  }

  send(chatId: number, text: string, files: File[], model?: string): Observable<AiEvent> {
    const form = new FormData();
    form.append('stream', '1');
    if (text) form.append('text', text);
    if (model) form.append('model', model);
    files.forEach(f => form.append('files[]', f));
    return this.stream(`${this.base}/chats/${chatId}/messages`, form);
  }

  regenerate(chatId: number): Observable<AiEvent> {
    const form = new FormData();
    form.append('stream', '1');
    return this.stream(`${this.base}/chats/${chatId}/regenerate`, form);
  }

  private stream(path: string, body: FormData): Observable<AiEvent> {
    return new Observable<AiEvent>(sub => {
      const abort = new AbortController();
      const headers: Record<string, string> = { Accept: 'text/event-stream' };
      const auth = this.auth.getAuthorizationHeader();
      if (auth) headers['Authorization'] = auth;

      fetch(`${environment.apiBaseUrl}${path}`, { method: 'POST', headers, body, signal: abort.signal })
        .then(async res => {
          if (!res.ok || !res.body) {
            let msg = res.status === 429 ? 'Too many AI requests. Wait a moment and try again.' : 'The AI assistant could not be reached.';
            try { const j = await res.json(); msg = j?.message ?? Object.values(j?.errors ?? {}).flat()[0] ?? msg; } catch { /* keep default */ }
            throw new Error(String(msg));
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let at: number;
            while ((at = buffer.indexOf('\n\n')) >= 0) {
              const block = buffer.slice(0, at);
              buffer = buffer.slice(at + 2);
              const line = block.split('\n').find(l => l.startsWith('data:'));
              if (line) {
                try { sub.next(JSON.parse(line.slice(5).trim()) as AiEvent); } catch { /* ignore a broken line */ }
              }
            }
          }
          sub.complete();
        })
        .catch(err => { if (err?.name !== 'AbortError') sub.error(err); });

      return () => abort.abort();
    });
  }
}
