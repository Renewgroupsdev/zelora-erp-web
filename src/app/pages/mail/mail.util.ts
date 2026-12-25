import { MailAddress, MailMessage } from './mail.service';

export interface Draft {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
}

export const emptyDraft = (): Draft => ({ to: '', cc: '', bcc: '', subject: '', body: '' });

/** "a@x.com, B <b@y.com>; c@z.com" -> the bare addresses. */
export function splitAddresses(value: string): string[] {
  return value.split(/[,;\n]+/).map(v => (v.match(/<([^>]+)>/)?.[1] ?? v).trim()).filter(Boolean);
}

export const who = (list: MailAddress[]): string => list.map(a => a.name || a.email).join(', ');

const join = (list: MailAddress[]) => list.map(a => a.email).join(', ');

const prefixed = (prefix: 'Re' | 'Fwd', subject: string) => (new RegExp(`^${prefix}:`, 'i').test(subject) ? subject : `${prefix}: ${subject}`);

/** Reply, reply all or forward, with the original quoted underneath. `me` is left out of reply all. */
export function draftFrom(m: MailMessage, mode: 'reply' | 'replyAll' | 'forward', me: string): Draft {
  const text = m.text || new DOMParser().parseFromString(m.html, 'text/html').body.textContent?.trim() || '';
  const header = `On ${m.date ? new Date(m.date).toLocaleString('en-IN') : 'an earlier date'}, ${who(m.from)} wrote:`;
  const quoted = `\n\n${header}\n${text.split('\n').map(line => `> ${line}`).join('\n')}`;

  if (mode === 'forward') return { ...emptyDraft(), subject: prefixed('Fwd', m.subject), body: quoted };

  const sender = m.reply_to.length ? m.reply_to : m.from;
  // Replying to a mail I sent goes to the people I sent it to.
  const primary = sender.every(a => a.email.toLowerCase() === me.toLowerCase()) ? m.to : sender;
  const taken = new Set([me.toLowerCase(), ...primary.map(a => a.email.toLowerCase())]);
  const others = mode === 'replyAll' ? [...m.to, ...m.cc].filter(a => !taken.has(a.email.toLowerCase())) : [];
  return { ...emptyDraft(), to: join(primary), cc: join(others), subject: prefixed('Re', m.subject), body: quoted };
}

/**
 * The page shown inside the sandboxed (script-less) frame. Remote images are blocked until asked for, because senders
 * use them to learn that the mail was opened.
 */
export function mailDocument(m: Pick<MailMessage, 'html' | 'text'>, images: boolean): string {
  const escape = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const body = m.html || `<pre style="white-space:pre-wrap;font-family:inherit">${escape(m.text)}</pre>`;
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src data:${images ? ' https:' : ''}`;
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank">`
    + `<style>body{font-family:Arial,sans-serif;font-size:14px;margin:12px;overflow-wrap:anywhere}img{max-width:100%}</style>${body}`;
}
