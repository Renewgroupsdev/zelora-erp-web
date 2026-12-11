import { WaTemplate } from '../whatsapp.models';

/** WhatsApp Chat Bot: types of the Laravel API under /api/whatsapp/chatbot. */

export type CbFlowStatus = 'draft' | 'active' | 'inactive';
export type CbTrigger = 'manual' | 'new_conversation' | 'keyword';
export type CbExecStatus = 'queued' | 'success' | 'failed' | 'no_connection' | 'skipped';
export type CbSessionStatus = 'active' | 'completed' | 'stopped';
/** button = a quick-reply button leads on; text = whatever the customer types leads on. */
export type CbConnectionTrigger = 'button' | 'text';

/** Port index of a template's "typed reply" (the customer writes instead of clicking). */
export const TEXT_PORT = -1;

/** An answer variable name: small letters, digits and _, starting with a letter (city, business_type). */
export const VARIABLE_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
export const RESERVED_VARIABLES = ['name', 'phone'];

export interface CbStats {
  total_flows: number;
  active_flows: number;
  inactive_flows: number;
  total_customers: number;
  messages_sent: number;
  successful_executions: number;
  failed_executions: number;
}

export interface CbFlowSummary {
  id: number;
  flow_name: string;
  description: string | null;
  status: CbFlowStatus;
  start_trigger: CbTrigger;
  account: { id: number; name: string } | null;
  phone_number: { id: number; label: string } | null;
  start_template: { id: number; name: string; language: string; status: string } | null;
  templates_count: number;
  connections_count: number;
  active_sessions_count: number;
  sessions_count: number;
  success_count: number;
  failed_count: number;
  created_by: string | null;
  activated_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

/** Values a template node is sent with. {name} / {phone} become the customer's, {city} ... the customer's saved answers. */
export interface CbNodeParams {
  header?: { text?: string; link?: string; media_id?: string; filename?: string };
  body?: string[];
  buttons?: Record<string, string>;
}

export interface CbNode {
  id?: number;
  key: string;
  template_id: number;
  template_name: string;
  template_language: string;
  x: number;
  y: number;
  parameters: CbNodeParams | null;
  /** The customer's answer to this template (typed text, or the button chosen) is saved as {answer_variable}. */
  answer_variable?: string | null;
  template?: WaTemplate | null;
}

export interface CbConnection {
  id?: number;
  source: string;
  trigger?: CbConnectionTrigger;
  button_index: number;
  target: string;
  button_title?: string | null;
  source_node_id?: number;
  target_node_id?: number;
}

export interface CbFlowDetail extends CbFlowSummary {
  account_id: number;
  phone_number_id: number | null;
  start_template_id: number | null;
  trigger_keywords: string[];
  nodes: CbNode[];
  connections: CbConnection[];
}

export interface CbSavePayload {
  flow_name?: string;
  description?: string | null;
  phone_number_id?: number | null;
  start_template_id?: number | null;
  start_trigger?: CbTrigger;
  trigger_keywords?: string[];
  nodes: { key: string; template_id: number; x: number; y: number; parameters: CbNodeParams | null; answer_variable: string | null }[];
  connections: { source: string; trigger: CbConnectionTrigger; button_index: number | null; target: string }[];
}

export interface CbIssue { code: string; message: string; node_key: string | null; }

export interface CbButton { index: number; type: string; text: string; url: string | null; phone_number: string | null; }

export interface CbPreviewMessage {
  node_key: string;
  node_id: number;
  template: { id: number; name: string; language: string; category: string; status: string } | null;
  header: { type: string; text?: string; link?: string | null; filename?: string | null } | null;
  body: string;
  footer: string | null;
  buttons: (CbButton & { target_key: string | null })[];
  answer_variable: string | null;
  /** Where a typed reply leads (null = typed replies do not lead on). */
  text_target_key: string | null;
}

export interface CbPreview {
  flow_id: number;
  business_name: string;
  start_node_key: string | null;
  /** Answer variables of the flow, and the sample values the bodies were rendered with ("[city]" when none was given). */
  variables: string[];
  sample_answers: Record<string, string>;
  messages: Record<string, CbPreviewMessage>;
  sequence: { node_key: string; step: number; template_name: string | null }[];
  valid: boolean;
  errors: CbIssue[];
  warnings: CbIssue[];
}

export interface CbExecution {
  id: number;
  flow_id: number;
  flow_name: string | null;
  session_id: number | null;
  customer_phone: string;
  event: 'start' | 'button_click' | 'text_reply';
  button_title: string | null;
  button_payload: string | null;
  reply_text: string | null;
  variable_name: string | null;
  from_template: string | null;
  template_name: string | null;
  node_key: string | null;
  message_id: number | null;
  wamid: string | null;
  execution_status: CbExecStatus;
  error_message: string | null;
  attempts: number;
  executed_at: string | null;
  created_at: string | null;
}

export interface CbSession {
  id: number;
  flow_id: number;
  flow_name: string | null;
  customer_phone: string;
  customer_name: string | null;
  conversation_id: number | null;
  current_template: string | null;
  current_node_key: string | null;
  session_status: CbSessionStatus;
  started_by: string;
  steps_count: number;
  variables: Record<string, string>;
  started_at: string | null;
  last_interaction_at: string | null;
  completed_at: string | null;
  ended_reason: string | null;
}

export interface CbExecutionDetail extends CbExecution {
  session: CbSession | null;
  message: { id: number; wamid: string | null; status: string; template_name: string | null; body: string | null; error_title: string | null; sent_at: string | null; delivered_at: string | null; read_at: string | null; failed_at: string | null } | null;
  trigger_message: { id: number; wamid: string; type: string; body: string | null; button_text: string | null; button_payload: string | null; created_at: string } | null;
  timeline: CbExecution[];
}

export interface CbPage<T> { data: T[]; current_page: number; last_page: number; per_page: number; total: number; }

export const CB_STATUS: Record<CbFlowStatus, { label: string; pill: string }> = {
  draft: { label: 'Draft', pill: '' },
  active: { label: 'Active', pill: 'green' },
  inactive: { label: 'Inactive', pill: 'orange' },
};

export const CB_EXEC_STATUS: Record<CbExecStatus, { label: string; pill: string }> = {
  queued: { label: 'Queued', pill: 'blue' },
  success: { label: 'Sent', pill: 'green' },
  failed: { label: 'Failed', pill: 'red' },
  no_connection: { label: 'No next template', pill: 'orange' },
  skipped: { label: 'Skipped', pill: '' },
};

export const CB_TRIGGER: Record<CbTrigger, string> = {
  manual: 'Sent by staff / template click',
  new_conversation: 'First message of a new customer',
  keyword: 'Customer sends a keyword',
};

/** Buttons of a template in Meta's order (the index a connection uses). */
export function templateButtons(t: WaTemplate | null | undefined): CbButton[] {
  const comp = (t?.components ?? []).find((c: any) => String(c.type).toUpperCase() === 'BUTTONS');
  return (comp?.buttons ?? []).map((b: any, index: number) => ({
    index, type: String(b.type ?? '').toUpperCase(), text: String(b.text ?? ''), url: b.url ?? null, phone_number: b.phone_number ?? null,
  }));
}
