/** One customer message of a lead's enquiry history, as a chat bubble. */
export interface EnquiryChatMessage {
  text: string;
  /** Source as stored ("WhatsApp", "Facebook", "Instagram", "Website", ...); '' when unknown. */
  source: string;
  /** Icon / colour family of the source. */
  channel: 'whatsapp' | 'facebook' | 'instagram' | 'website' | 'other';
  /** Moment the message was received; null for the first line, which carries no date. */
  at: Date | null;
}

export interface EnquiryChatDay {
  key: string;
  label: string;
  messages: EnquiryChatMessage[];
}

const LINE = /^\[(\d{2})-(\d{2})-(\d{4}) (\d{2}):(\d{2}) [·•] ([^\]]*)\]\s?(.*)$/;

export function channelOf(source: string | null | undefined): EnquiryChatMessage['channel'] {
  const s = (source ?? '').toLowerCase();
  if (s.includes('whatsapp')) return 'whatsapp';
  if (s.includes('facebook') || s.includes('meta')) return 'facebook';
  if (s.includes('instagram')) return 'instagram';
  if (s.includes('website') || s.includes('web')) return 'website';
  return 'other';
}

/**
 * Turns the lead's stored enquiry history (customer_leads.reason: one "[dd-mm-yyyy HH:mm · Source] text" line per
 * repeat enquiry, the first line undated) into chat messages, oldest first. Nothing is invented: a line without a
 * date keeps `at: null` and falls back to the lead's own source; an unparsable line is kept as plain text.
 */
export function parseEnquiryChat(reason: string | null | undefined, leadSource = ''): EnquiryChatMessage[] {
  const out: EnquiryChatMessage[] = [];
  for (const raw of String(reason ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const m = LINE.exec(raw.trim());
    if (m) {
      const source = m[6].trim();
      out.push({ text: clean(m[7]), source, channel: channelOf(source), at: new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) });
    } else if (raw.trim()) {
      // a further line of the previous message (multi-line text), else the undated first enquiry
      const last = out[out.length - 1];
      if (last) {
        last.text += '\n' + raw.trim();
      } else {
        const source = /^whatsapp:/i.test(raw.trim()) ? 'WhatsApp' : leadSource;
        out.push({ text: clean(raw.trim()), source, channel: channelOf(source), at: null });
      }
    }
  }
  return out.sort((a, b) => (a.at?.getTime() ?? -Infinity) - (b.at?.getTime() ?? -Infinity));
}

/** "WhatsApp: Hi" -> "Hi" (the prefix only repeats the source shown on the bubble). */
function clean(text: string): string {
  const t = text.trim();
  const prefix = /^(?:whatsapp|facebook|instagram|website|meta)\s*:\s*/i;
  const stripped = t.replace(prefix, '').trim();
  return stripped || t;
}

/** Groups messages by calendar day for the date separators. */
export function groupByDay(messages: EnquiryChatMessage[]): EnquiryChatDay[] {
  const days: EnquiryChatDay[] = [];
  for (const m of messages) {
    const key = m.at ? `${m.at.getFullYear()}-${m.at.getMonth()}-${m.at.getDate()}` : 'undated';
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      day = { key, label: m.at ? m.at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'First enquiry', messages: [] };
      days.push(day);
    }
    day.messages.push(m);
  }
  return days;
}
