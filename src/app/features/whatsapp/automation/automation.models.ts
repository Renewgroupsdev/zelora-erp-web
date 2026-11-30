// WhatsApp automation flows (visual builder). Mirrors the API of WhatsAppAutomationController.

export type AutoNodeType = 'start' | 'template' | 'payment' | 'appointment' | 'delay' | 'condition' | 'end';
export type AutoFlowStatus = 'draft' | 'active' | 'paused' | 'archived';
export type AutoTrigger = 'manual' | 'new_conversation' | 'keyword';
export type AutoRestart = 'never' | 'after_completion' | 'anytime';

export interface AutoTemplateValues {
  body?: string[];
  header?: { text?: string; link?: string };
  buttons?: Record<number, string>;
}

export interface AutoConditionRule { field: string; op: string; value?: string; key?: string; }

export interface AutoNodeConfig {
  values?: AutoTemplateValues;
  // payment
  amount?: number | null;
  amount_from?: string;
  description?: string;
  expire_minutes?: number;
  message?: string;
  // appointment
  branch_type?: 'branch' | 'franchise' | null;
  branch_id?: number | null;
  days_ahead?: number;
  // delay
  minutes?: number;
  // condition
  rules?: AutoConditionRule[];
  match?: 'all' | 'any';
  // end
  template_id?: number | null;
}

export interface AutoNode {
  key: string;
  type: AutoNodeType;
  template_id?: number | null;
  label?: string | null;
  config?: AutoNodeConfig;
  x: number;
  y: number;
}

export interface AutoEdge { from: string; port: string; to: string; enabled?: boolean; }

export interface AutoGraph { nodes: AutoNode[]; edges: AutoEdge[]; }

export interface AutoFlowSummary {
  id: number;
  name: string;
  description: string | null;
  status: AutoFlowStatus;
  account: { id: number; name: string } | null;
  phone_number: { id: number; display_phone_number: string | null; label: string } | null;
  trigger_type: AutoTrigger;
  trigger_config: { keywords?: string[] } | null;
  start_on_template_click: boolean;
  restart_policy: AutoRestart;
  start_template_id: number | null;
  version: number | null;
  published_at: string | null;
  draft_changed: boolean;
  steps: number;
  open_journeys: number;
  executions_count: number;
  completed_count: number;
  updated_at: string | null;
}

export interface AutoFlowDetail extends AutoFlowSummary {
  account_id: number;
  phone_number_id: number | null;
  draft: AutoGraph;
  published_graph: AutoGraph | null;
  warnings: string[];
}

export interface AutoCatalogTemplate {
  id: number;
  name: string;
  language: string;
  category: string;
  status: string;
  approved: boolean;
  components: any[];
  ports: { port: string; label: string }[];
  buttons: { type: string; text?: string; url?: string }[];
  parameters: {
    header: null | { type: 'text' | 'image' | 'video' | 'document'; example?: string | null };
    body: number;
    body_examples?: string[];
    buttons: { index: number; type: 'url' | 'copy_code' | 'otp'; example?: string | null }[];
  };
}

export interface AutoCatalog {
  templates: AutoCatalogTemplate[];
  numbers: { id: number; display_phone_number: string | null; label: string }[];
  placeholders: Record<string, string>;
}

export interface AutoValidation { errors: Record<string, string>; warnings: string[]; publishable: boolean; }

export interface AutoVersion {
  id: number; version: number; current: boolean; steps: number; warnings: string[]; published_at: string | null; published_by: string | null; journeys: number;
}

/** What each step type looks like in the palette and on the canvas. */
export const NODE_META: Record<AutoNodeType, { label: string; icon: string; color: string; hint: string }> = {
  start: { label: 'Start', icon: 'bi-play-fill', color: '#128c7e', hint: 'Where every journey begins. Connect it to the first template.' },
  template: { label: 'Template', icon: 'bi-chat-square-text-fill', color: '#25d366', hint: 'Sends an approved WhatsApp template. Each quick-reply button can lead to a next step.' },
  payment: { label: 'Payment', icon: 'bi-credit-card-2-front-fill', color: '#6f42c1', hint: 'Sends a Razorpay payment link; continues when it is paid, fails or expires.' },
  appointment: { label: 'Appointment', icon: 'bi-calendar2-check-fill', color: '#0d6efd', hint: 'The customer picks a date and time slot in the chat; continues once booked.' },
  delay: { label: 'Delay', icon: 'bi-hourglass-split', color: '#f59f00', hint: 'Waits, then continues by itself.' },
  condition: { label: 'Condition', icon: 'bi-signpost-split-fill', color: '#e8590c', hint: 'Takes the Yes or No path from the journey data.' },
  end: { label: 'End', icon: 'bi-flag-fill', color: '#c92a2a', hint: 'Completes the journey; can send a final template.' },
};

/** The outcome ports of the action steps (template ports come from its buttons). */
export const ACTION_PORTS: Partial<Record<AutoNodeType, { port: string; label: string }[]>> = {
  start: [{ port: 'next', label: 'Start' }],
  payment: [{ port: 'paid', label: 'Paid' }, { port: 'failed', label: 'Payment failed' }, { port: 'expired', label: 'Link expired' }],
  appointment: [{ port: 'booked', label: 'Booked' }, { port: 'declined', label: 'Did not book' }],
  delay: [{ port: 'next', label: 'After the wait' }],
  condition: [{ port: 'true', label: 'Yes' }, { port: 'false', label: 'No' }],
  end: [],
};

export const CONDITION_FIELDS = [
  { value: 'payment_status', label: 'Payment status' },
  { value: 'appointment_booked', label: 'Appointment booked' },
  { value: 'customer_exists', label: 'Existing customer' },
  { value: 'button', label: 'Button clicked' },
  { value: 'context', label: 'Journey value' },
];

export const CONDITION_OPS = [
  { value: 'eq', label: 'is' },
  { value: 'neq', label: 'is not' },
  { value: 'exists', label: 'has a value' },
  { value: 'not_exists', label: 'is empty' },
];

// ---- tracking ----

export type JourneyFilter = 'active' | 'completed' | 'pending_payment' | 'failed_payment' | 'abandoned' | 'replied' | 'paused' | 'stopped' | 'test';

export interface AutoJourney {
  id: number;
  flow: { id: number; name: string } | null;
  version: number | null;
  customer: { name: string; wa_id: string; customer_id: number | null } | null;
  conversation_id: number | null;
  status: string;
  is_test: boolean;
  start_source: string;
  start_template: string | null;
  current_step: { type: AutoNodeType; label: string | null } | null;
  customer_actions: number;
  payment: { status: string; amount: number } | null;
  appointment: { id: number; date: string | null; time: string | null; status: string } | null;
  started_at: string | null;
  last_interaction_at: string | null;
  completed_at: string | null;
  ended_reason: string | null;
}

export interface AutoTimelineEvent {
  id: number;
  event: string;
  level: 'error' | 'warning' | 'customer' | 'success' | 'info';
  port: string | null;
  label: string | null;
  step: { type: AutoNodeType; label: string | null } | null;
  message: { type: string; template: string | null; status: string; excerpt: string; delivered_at: string | null; read_at: string | null; error: string | null } | null;
  at: string | null;
}

export interface AutoJourneyDetail extends AutoJourney {
  context: Record<string, string | number | null>;
  timeline: AutoTimelineEvent[];
  payments: { id: number; amount: number; purpose: string | null; status: string; link: string | null; gateway_payment_id: string | null; paid_at: string | null; expires_at: string | null }[];
}

export interface AutoJourneyPage { items: AutoJourney[]; total: number; page: number; last_page: number; counts: Record<JourneyFilter, number>; }

export interface AutoLogEntry {
  id: number; event: string; level: AutoTimelineEvent['level']; label: string | null; port: string | null;
  step: { type: AutoNodeType; label: string | null } | null; journey_id: number;
  flow: { id: number; name: string } | null; customer: { name: string; wa_id: string } | null; at: string | null;
}

export interface AutoAnalytics {
  days: number;
  totals: { started: number; open: number; completed: number; abandoned: number; stopped: number; conversion: number };
  steps: { key: string; type: AutoNodeType; label: string; reached: number; clicks: { port: string; label: string; n: number }[] }[];
  messages: { sent: number; delivered: number; read: number; failed: number };
  payments: { links: number; paid: number; amount_paid: number; failed_or_expired: number };
  appointments: number;
  daily: { day: string; started: number; completed: number }[];
}

/** Journey status in words, and its pill colour. */
export const JOURNEY_STATUS: Record<string, { label: string; pill: string }> = {
  active: { label: 'Active', pill: 'blue' },
  waiting_payment: { label: 'Waiting for payment', pill: 'orange' },
  waiting_appointment: { label: 'Choosing a slot', pill: 'orange' },
  waiting_delay: { label: 'Waiting (delay)', pill: 'blue' },
  paused: { label: 'Paused', pill: 'orange' },
  completed: { label: 'Completed', pill: 'green' },
  stopped: { label: 'Stopped', pill: '' },
  failed: { label: 'Failed', pill: 'red' },
  abandoned: { label: 'Abandoned', pill: '' },
};
