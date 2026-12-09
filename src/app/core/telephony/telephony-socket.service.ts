import { Injectable, inject, signal } from '@angular/core';
import Echo from 'laravel-echo';
import Pusher from 'pusher-js';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';

/** Socket link state: `connected` = live events flow; anything else = the consumers poll. */
export type SocketState = 'off' | 'connecting' | 'connected' | 'unavailable';

/** A telephony event as broadcast by the backend (App\Events\Telephony\*, `broadcastAs()` names). */
export interface TelephonySocketEvent {
  name: string;
  data: any;
}

/** Every event the telephony channels carry (backend `broadcastAs()`). */
const EVENTS = [
  'call.incoming',
  'call.ringing',
  'call.waiting',
  'call.answered',
  'call.connected',
  'call.ended',
  'call.missed',
  'agent.status.changed',
  'call.alert.created',
  'lead.changed',
];

/** Who holds the connection open: the telephony dock and the notification bell share one socket. */
export type SocketOwner = 'telephony' | 'bell';

/**
 * WebSocket link to Laravel Reverb (Pusher protocol). Private channels are authorised at POST /api/broadcasting/auth
 * with the current Bearer token (read on every authorisation, so token refreshes are picked up).
 *
 * One connection is shared: the telephony service joins its call channels (`join()`), the notification bell listens on
 * its own channels (`listen()`). Each opens it with `connect(owner)` and closes its part with `disconnect(owner)`; the
 * socket itself closes when nobody uses it any more. Both still poll (slower) as a fallback when it is down.
 */
@Injectable({ providedIn: 'root' })
export class TelephonySocketService {
  private readonly auth = inject(AuthService);

  readonly state = signal<SocketState>('off');

  private echo: Echo<'reverb'> | null = null;
  private readonly owners = new Set<SocketOwner>();
  /** Channels joined per owner, so one owner leaving does not drop the other's channels. */
  private readonly channels: Record<SocketOwner, Set<string>> = { telephony: new Set(), bell: new Set() };
  /** channel|event pairs already listened to (listen() is idempotent). */
  private readonly listening = new Set<string>();
  private onEvent?: (event: TelephonySocketEvent) => void;

  /**
   * Opens the shared socket for `owner`. The telephony service passes its event handler (for the channels it `join()`s);
   * older callers that pass only a handler are the telephony owner.
   */
  connect(ownerOrHandler: SocketOwner | ((event: TelephonySocketEvent) => void), onEvent?: (event: TelephonySocketEvent) => void): void {
    const owner: SocketOwner = typeof ownerOrHandler === 'string' ? ownerOrHandler : 'telephony';
    const handler = typeof ownerOrHandler === 'function' ? ownerOrHandler : onEvent;
    this.owners.add(owner);
    if (handler) this.onEvent = handler;
    if (this.echo) return;

    if (environment.realtime === 'firebase') {
      void this.connectFirebase();
      return;
    }

    const cfg = environment.reverb;
    if (!cfg?.key || !cfg.host) {
      this.state.set('unavailable');
      return;
    }

    this.state.set('connecting');
    this.echo = new Echo({
      broadcaster: 'reverb',
      Pusher,
      key: cfg.key,
      wsHost: cfg.host,
      wsPort: cfg.port,
      wssPort: cfg.port,
      forceTLS: cfg.scheme === 'https',
      enabledTransports: ['ws', 'wss'],
      channelAuthorization: {
        endpoint: `${environment.apiBaseUrl}broadcasting/auth`,
        transport: 'ajax',
        customHandler: ({ socketId, channelName }, callback) => {
          fetch(`${environment.apiBaseUrl}broadcasting/auth`, {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              Authorization: this.auth.getAuthorizationHeader() ?? '',
            },
            body: JSON.stringify({ socket_id: socketId, channel_name: channelName }),
          })
            .then(async res => {
              if (!res.ok) throw new Error(`Channel ${channelName} refused (${res.status})`);
              callback(null, await res.json());
            })
            .catch(err => callback(err instanceof Error ? err : new Error(String(err)), null));
        },
      },
    });

    const connection = this.echo.connector.pusher.connection;
    connection.bind('state_change', ({ current }: { current: string }) => {
      this.state.set(current === 'connected' ? 'connected' : current === 'connecting' || current === 'initialized' ? 'connecting' : 'unavailable');
    });
  }

  /** Telephony: joins `private-{name}` (idempotent) and forwards its telephony events to the telephony handler. */
  join(name: string): void {
    if (environment.realtime === 'firebase') {
      this.channels.telephony.add(name);
      for (const event of EVENTS) this.listenFirebase('telephony', name, event, (data: any) => this.onEvent?.({ name: event, data }));
      return;
    }
    if (!this.echo) return;
    for (const event of EVENTS) {
      // broadcastAs() names are custom, so Echo needs the leading dot (no App\Events namespace prefix).
      this.subscribe('telephony', name, event, (data: any) => this.onEvent?.({ name: event, data }));
    }
  }

  /** Any owner: listens to one event of `private-{name}` (idempotent per channel + event). */
  listen(owner: SocketOwner, name: string, event: string, handler: (data: any) => void): void {
    if (environment.realtime === 'firebase') return this.listenFirebase(owner, name, event, handler);
    if (!this.echo) return;
    this.subscribe(owner, name, event, handler);
  }

  leave(name: string): void {
    if (environment.realtime === 'firebase') {
      this.fbWatches.get(this.fbKey(name))?.off?.();
      this.fbWatches.delete(this.fbKey(name));
      return;
    }
    if (!this.echo) return;
    this.channels.telephony.delete(name);
    this.channels.bell.delete(name);
    this.forget(name);
    this.echo.leave(name);
  }

  /** Closes `owner`'s part (its channels); the socket itself closes once no owner uses it. No owner = telephony (older callers). */
  disconnect(owner: SocketOwner = 'telephony'): void {
    this.owners.delete(owner);
    if (environment.realtime === 'firebase') {
      for (const [key, w] of [...this.fbWatches]) {
        w.handlers = w.handlers.filter(h => h.owner !== owner);
        if (!w.handlers.length) { w.off?.(); this.fbWatches.delete(key); }
      }
      if (owner === 'telephony') this.onEvent = undefined;
      if (!this.owners.size) void this.fbClose();
      return;
    }
    if (owner === 'telephony') this.onEvent = undefined;

    if (this.owners.size && this.echo) {
      const others = [...this.owners].flatMap(o => [...this.channels[o]]);
      for (const name of this.channels[owner]) {
        if (others.includes(name)) continue;
        this.forget(name);
        this.echo.leave(name);
      }
      this.channels[owner].clear();
      return;
    }

    this.channels.telephony.clear();
    this.channels.bell.clear();
    this.listening.clear();
    this.echo?.disconnect();
    this.echo = null;
    this.onEvent = undefined;
    this.state.set('off');
  }

  private subscribe(owner: SocketOwner, name: string, event: string, handler: (data: any) => void): void {
    this.channels[owner].add(name);
    const key = `${name}|${event}`;
    if (this.listening.has(key) || !this.echo) return;
    this.listening.add(key);
    this.echo.private(name).listen(`.${event}`, handler);
  }

  private forget(name: string): void {
    for (const key of [...this.listening]) if (key.startsWith(`${name}|`)) this.listening.delete(key);
  }

  // ---- Firebase Realtime Database (BROADCAST_CONNECTION=firebase): every event the backend would send over Reverb is written to
  // events/{channel}/{pushId} = {event, data, ts}; the same join() / listen() calls read it from there. ----

  private fb: { db: any; mod: any; app: any; auth: any; offset: number } | null = null;
  private fbConnecting = false;
  /** Per channel key: the handlers by event name, and the Firebase listener that feeds them. */
  private readonly fbWatches = new Map<string, { handlers: { owner: SocketOwner; event: string; handler: (data: any) => void }[]; off?: () => void }>();

  /** `telecaller.5` -> `telecaller_5` (the backend's FirebaseBroadcaster::key). */
  private fbKey(name: string): string {
    const plain = name.replace(/^(private|presence)-/, '').replace(/[.$#[\]/]/g, '_');
    return this.fbChannels?.[plain] ?? plain; // database-secret mode: the unguessable path the API gave for this channel
  }

  /** Database-secret mode: plain channel key -> the path it is stored under (only this login's channels). Null = token mode. */
  private fbChannels: Record<string, string> | null = null;

  private listenFirebase(owner: SocketOwner, name: string, event: string, handler: (data: any) => void): void {
    const key = this.fbKey(name);
    this.channels[owner].add(name);
    let watch = this.fbWatches.get(key);
    if (!watch) { watch = { handlers: [] }; this.fbWatches.set(key, watch); }
    if (!watch.handlers.some(h => h.owner === owner && h.event === event)) watch.handlers.push({ owner, event, handler });
    if (this.fb) this.fbAttach(key);
  }

  /** Loads Firebase on demand, signs in with the custom token the API mints for this login, then starts the waiting listeners. */
  private async connectFirebase(): Promise<void> {
    const cfg = environment.firebase;
    if (!cfg?.apiKey || !cfg.databaseURL) { this.state.set('unavailable'); return; }
    if (this.fb || this.fbConnecting) return;
    this.fbConnecting = true;
    this.state.set('connecting');
    try {
      const [{ initializeApp }, authMod, dbMod] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/database')]);
      const res = await fetch(`${environment.apiBaseUrl}firebase-token`, { headers: { Accept: 'application/json', Authorization: this.auth.getAuthorizationHeader() ?? '' } });
      if (!res.ok) throw new Error(`firebase-token refused (${res.status})`);
      const body = (await res.json())?.data ?? {};
      const app = initializeApp(cfg, 'live-events');
      const auth = authMod.getAuth(app);
      if (body.token) await authMod.signInWithCustomToken(auth, body.token as string);
      else if (body.channels) this.fbChannels = body.channels as Record<string, string>; // no key on the server: read the named paths, no sign-in
      else throw new Error('firebase-token gave neither a token nor channels');
      const db = dbMod.getDatabase(app);
      this.fb = { db, mod: dbMod, app, auth, offset: 0 };
      // Firebase's own clock (events are stamped with it): offset of this browser against it
      // The listeners below filter events by Firebase's clock (ts >= now + offset - 2 s). Attaching before the offset is known used the
      // raw browser clock: a PC running a few seconds ahead then dropped every event stamped by Firebase just before it. Wait for it.
      await new Promise<void>(resolve => {
        const wait = setTimeout(resolve, 3000);
        dbMod.onValue(dbMod.ref(db, '.info/serverTimeOffset'), (s: any) => {
          if (this.fb) this.fb.offset = Number(s.val()) || 0;
          clearTimeout(wait);
          resolve();
        });
      });
      dbMod.onValue(dbMod.ref(db, '.info/connected'), (s: any) => {
        this.state.set(s.val() === true ? 'connected' : 'connecting');
        if (this.debug()) console.debug(`[live-events] firebase ${s.val() === true ? 'connected' : 'connecting'}`);
      });
      for (const key of this.fbWatches.keys()) this.fbAttach(key);
    } catch {
      this.state.set('unavailable');
    } finally {
      this.fbConnecting = false;
    }
  }

  /**
   * Listens to events/{key}: new events only (stamped after the moment of attaching, minus a 2 s margin), each handed to the
   * handlers of its event name. A reconnect re-attaches with a fresh start time; keys already handled are skipped.
   */
  private fbAttach(key: string): void {
    const watch = this.fbWatches.get(key);
    if (!this.fb || !watch || watch.off) return;
    const { db, mod, offset } = this.fb;
    const since = Date.now() + offset - 2000;
    const done = new Set<string>();
    watch.off = mod.onChildAdded(mod.query(mod.ref(db, `events/${key}`), mod.orderByChild('ts'), mod.startAt(since)), (snap: any) => {
      if (done.has(snap.key)) return;
      done.add(snap.key);
      const v = snap.val();
      if (this.debug()) console.debug(`[live-events] firebase -> ${v?.event}`, { channel: key, id: snap.key, data: v?.data, ts: v?.ts });
      for (const h of watch.handlers) if (h.event === v?.event) h.handler(v?.data ?? {});
    });
  }

  /** Debug log of every Firebase event received: run `localStorage.setItem('live-events-debug', '1')` in the browser console and reload. */
  private debug(): boolean {
    try { return localStorage.getItem('live-events-debug') === '1'; } catch { return false; }
  }

  private async fbClose(): Promise<void> {
    const fb = this.fb;
    for (const w of this.fbWatches.values()) w.off?.();
    this.fbWatches.clear();
    this.fbChannels = null;
    this.channels.telephony.clear();
    this.channels.bell.clear();
    this.fb = null;
    this.state.set('off');
    if (!fb) return;
    try { await (await import('firebase/auth')).signOut(fb.auth); await (await import('firebase/app')).deleteApp(fb.app); } catch { /* already closed */ }
  }
}
