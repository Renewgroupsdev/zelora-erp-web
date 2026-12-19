export type SmPlatform = 'facebook' | 'instagram';
export type SmPostType = 'feed' | 'carousel' | 'video' | 'reel' | 'story';
export type SmStatus = 'DRAFT' | 'SCHEDULED' | 'PROCESSING' | 'PUBLISHING' | 'PUBLISHED' | 'FAILED' | 'CANCELLED' | 'RETRY_PENDING';
export type SmGroup = 'all' | 'scheduled' | 'published' | 'drafts' | 'failed' | 'cancelled';

export interface SmAccount {
  id: number;
  page_id: string;
  page_name: string;
  page_picture_url: string | null;
  status: string;
  token_status: string;
  instagram: { id: string; username: string | null; name: string | null; picture_url: string | null } | null;
  instagram_checked_at: string | null;
  missing_permissions: { facebook: string[]; instagram: string[]; insights: string[] };
  permissions_checked: boolean;
}

export interface SmAccountsResponse {
  accounts: SmAccount[];
  timezone: string;
  limits: Record<string, any>;
  facebook_schedule_min_minutes: number;
  publishing_scopes_requested: boolean;
  media_base_url_set: boolean;
}

export interface SmMedia {
  id: number;
  media_type: 'image' | 'video';
  mime_type: string;
  url: string | null;
  thumbnail_url: string | null;
  file_size: number;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  original_name: string | null;
  alt_text: string | null;
  platform: SmPlatform | null;
  display_order: number;
  converted_to_jpeg: boolean;
}

export interface SmInsight {
  metrics: Record<string, any>;
  unavailable: Record<string, string> | null;
  retrieved_at: string | null;
}

export interface SmPlatformRow {
  id: number;
  platform: SmPlatform;
  status: SmStatus;
  schedule_mode: 'native' | 'app' | null;
  platform_caption: string | null;
  platform_post_id: string | null;
  permalink: string | null;
  published_at: string | null;
  attempts: number;
  next_attempt_at: string | null;
  error_message: string | null;
  error_code?: string | null;
  error_subcode?: string | null;
  meta_error_message?: string | null;
  insights?: SmInsight | null;
}

export interface SmPost {
  id: number;
  meta_connection_id: number;
  account: { page_name: string; page_picture_url: string | null; instagram_username: string | null; instagram_picture_url: string | null } | null;
  post_title: string | null;
  caption: string | null;
  post_type: SmPostType;
  status: SmStatus;
  scheduled_at: string | null;
  timezone: string;
  published_at: string | null;
  link_url: string | null;
  hashtags: string[];
  first_comment: string | null;
  call_to_action: { type?: string; link?: string } | null;
  thumbnail_url: string | null;
  editable: boolean;
  platforms: SmPlatformRow[];
  media: SmMedia[];
  created_by: string | null;
  updated_by: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface SmPagination { page: number; per_page: number; total: number; last_page: number }

export interface SmTask {
  key: string;
  title: string;
  platform: SmPlatform | null;
  formats: SmPostType[];
  target: number;
  count: number;
  done: number;
  completed: boolean;
  latest_post_id: number | null;
  create_post_type: SmPostType | null;
}

export interface SmWeeklyPlan {
  plan_id: number;
  week_start: string;
  week_end: string;
  status: 'active' | 'completed' | 'missed';
  goal: number;
  completed_tasks: number;
  total_tasks: number;
  tasks: SmTask[];
  timezone: string;
  days_left: number;
  updated_at: string;
}

export interface SmHistoryWeek {
  week_start: string;
  week_end: string;
  total: number;
  published: number;
  failed: number;
  pending: number;
  cancelled: number;
  completed_tasks: number;
  total_tasks: number;
  completion_percent: number;
  tasks: SmTask[];
}

export interface SmAchievement { key: string; title: string; platform: SmPlatform | null; target: number; count: number; earned: boolean; percent: number }

export interface SmLog {
  id: number;
  platform: SmPlatform | null;
  action: string;
  status: 'success' | 'failed' | 'info';
  error_code: string | null;
  error_message: string | null;
  request: Record<string, any> | null;
  response: Record<string, any> | null;
  user: string | null;
  attempted_at: string | null;
}

export interface SmInsightRow extends SmPlatformRow {
  post_id: number;
  post_type: SmPostType;
  caption: string;
  thumbnail_url: string | null;
  account_name: string | null;
  insights?: SmInsight | null;
}

export interface SmSaveBody {
  meta_connection_id: number;
  post_type: SmPostType;
  platforms: SmPlatform[];
  post_title?: string | null;
  caption?: string | null;
  platform_captions?: Partial<Record<SmPlatform, string | null>>;
  hashtags?: string[];
  link_url?: string | null;
  first_comment?: string | null;
  call_to_action?: { type?: string | null; link?: string | null } | null;
  media?: { id: number; platform?: SmPlatform | null; alt_text?: string | null }[];
  idempotency_key?: string;
  action?: 'draft' | 'schedule' | 'publish';
  scheduled_date?: string;
  scheduled_time?: string;
  timezone?: string;
}

export const SM_STATUS_LABEL: Record<SmStatus, string> = {
  DRAFT: 'Draft', SCHEDULED: 'Scheduled', PROCESSING: 'Processing', PUBLISHING: 'Publishing', PUBLISHED: 'Published',
  FAILED: 'Failed', CANCELLED: 'Cancelled', RETRY_PENDING: 'Retry pending',
};

export const SM_STATUS_TONE: Record<SmStatus, string> = {
  DRAFT: '', SCHEDULED: 'blue', PROCESSING: 'orange', PUBLISHING: 'orange', PUBLISHED: 'green',
  FAILED: 'red', CANCELLED: '', RETRY_PENDING: 'orange',
};

export const SM_TYPE_LABEL: Record<SmPostType, string> = { feed: 'Post', carousel: 'Carousel', video: 'Video', reel: 'Reel', story: 'Story' };

export const SM_PLATFORM_ICON: Record<SmPlatform, string> = { facebook: 'bi-facebook', instagram: 'bi-instagram' };

/** Laravel's error body -> one readable sentence (validation errors joined). */
export function smError(err: any): string {
  const body = err?.error;
  const errors = body?.errors ? Object.values(body.errors).flat() as string[] : [];
  return errors.length ? errors.join(' ') : (body?.message || 'Something went wrong. Please try again.');
}
