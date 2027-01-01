import { FollowUpEntry } from '../common-services/crm-flow.service';

export type DetailTrendDirection = 'up' | 'down' | 'neutral';

export type DetailCardIconVariant = 'primary' | 'green' | 'orange' | 'blue' | 'purple' | 'red' | 'teal';

export interface DetailCardData {
  label: string;
  value: string | number;
  trendText?: string;
  trendDirection?: DetailTrendDirection;
  icon?: string;
  iconVariant?: DetailCardIconVariant;
  sparkline?: number[];
}

export interface ChartDatum {
  label: string;
  value: number;
}

export interface BreadcrumbItem {
  label: string;
  link?: string | unknown[];
  icon?: string;
}

export interface FilterOption {
  key: string;
  label: string;
  options?: string[];
  multiSelect?: boolean;
  /** Date filter only: button text while no range is picked (default 'All Dates'), for pages with a default period. */
  emptyLabel?: string;
}

export interface CommonFilterState {
  status: string | null;
  source: string | null;
  branch: string[];
  telecaller: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  type?: string | null;
}

export type ExportFormat = 'xlsx' | 'pdf';

export type TableColumnType = 'text' | 'lead' | 'branch' | 'badge' | 'action' | 'rowActions' | 'avatarGroup' | 'callLog' | 'quickActions' | 'rating' | 'recording';

export interface QuickAction {
  key: string;
  icon: string;
  label: string;
  variant?: 'primary' | 'danger' | 'default';
  /** Roles & Permissions action slug; the table hides the button when the role is not ticked on it. */
  permission?: string;
  /** Stays clickable on a row another telecaller has locked (read-only actions: view, audit log). */
  keepOnLock?: boolean;
  /** Keeps the page's own icon instead of the logo set for the action on Roles & Permissions. */
  fixedIcon?: boolean;
  /** Keep this label as the hover text: it is not replaced by the Roles & Permissions action name (several buttons can share one permission). */
  fixedLabel?: boolean;
}

export interface TableColumn {
  key: string;
  header: string;
  type?: TableColumnType;
  /** Preferred share of the table width, e.g. '10%'. Shares are normalised, so adding columns never overflows the card. */
  width?: string;
  /** Smallest readable width in px (default 100, or the button width for action columns). The table scrolls sideways rather than squeezing a column below this. */
  minWidth?: number;
  sortable?: boolean;
  /** `recording` columns: API path of the file download, `{id}` is replaced by the row's id. */
  downloadPath?: string;
}

export interface LeadCell {
  name: string;
  /** Hide the avatar / thumbnail and show the name only. */
  noAvatar?: boolean;
  subtitle?: string;
  /** Optional thumbnail shown in place of the initials avatar. */
  photo?: string;
  /** Small tag after the name (e.g. "Nill Card"). */
  badge?: string;
}

export interface CallerAvatar {
  name: string;
  empNo: string;
  image?: string;
}

export interface CallerLogEntry {
  telecallerName: string;
  empNo: string;
  dateTime: string;
  notes: string;
}

export type TableRow = Record<string, string | number | LeadCell | CallerAvatar[] | CallerLogEntry[] | FollowUpEntry[] | QuickAction[]>;

export interface TablePageChangeEvent {
  page: number;
  pageSize: number;
}

export interface TableReorderEvent {
  previousIndex: number;
  currentIndex: number;
  rows: TableRow[];
}

export interface TableTransferEvent {
  row: TableRow;
  previousIndex: number;
  currentIndex: number;
  previousContainerId: string;
  currentContainerId: string;
}