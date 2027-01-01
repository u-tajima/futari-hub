export type TabId = 'home' | 'calendar' | 'finance' | 'tasks' | 'album';

export type OwnerType = 'me' | 'partner' | 'both';
export type EventRecurrence = 'none' | 'weekly' | 'monthly' | 'yearly';
export type EventSource = 'app' | 'google';
export type TaskRecurrence = 'none' | 'daily' | 'weekly' | 'biweekly' | 'monthly';
export type TaskListType = 'shopping' | 'routine' | 'project';
export type PartyId = 'husband' | 'wife' | 'house';
export type PayerType = 'user' | 'shared_account';
export type TransactionSource = 'manual' | 'email_auto' | 'csv_import';
export type TransactionStatus = 'provisional' | 'confirmed';

export const PARTY_LABELS: Record<PartyId, string> = {
  husband: '夫',
  wife: '妻',
  house: '家',
};

export interface SharedAccountLink {
  id: string;
  label: string;
  institution: string;
  url: string;
  kind: 'bank' | 'card';
}

export interface SharedBalanceSnapshot {
  id: string;
  month: string; // YYYY-MM
  balance: number;
  recordedAt: string;
  note?: string;
}

export interface Household {
  id: string;
  name: string;
  invite_code: string;
  line_group_id?: string | null;
  line_bot_url?: string | null;
  shared_account_links: SharedAccountLink[];
  shared_balance_snapshots: SharedBalanceSnapshot[];
  created_at: string;
}

export interface AppUser {
  id: string;
  household_id: string | null;
  line_user_id: string;
  display_name: string;
  party_role: 'husband' | 'wife';
  avatar_url?: string | null;
  accent_color: string;
  google_connected?: boolean;
  google_email?: string | null;
}

export interface CalendarEvent {
  id: string;
  household_id: string;
  title: string;
  owner_type: OwnerType;
  created_by: string;
  start_at: string; // ISO string
  end_at?: string | null;
  is_all_day: boolean;
  recurrence_rule: EventRecurrence;
  memo?: string | null;
  source?: EventSource;
  google_event_id?: string | null;
  google_calendar_id?: string | null;
  google_raw_title?: string | null;
  google_raw_memo?: string | null;
  is_details_revealed?: boolean;
}

export interface DailyStatus {
  id: string;
  household_id: string;
  user_id: string;
  target_date: string; // YYYY-MM-DD
  dinner_needed: boolean | null;
  return_time: string | null;
}

export interface Transaction {
  id: string;
  household_id: string;
  date: string; // YYYY-MM-DD
  amount: number;
  merchant_name: string | null;
  category: string;
  memo: string | null;
  payer_party: PartyId; // 立替元（実際に払った人・口座: 夫 / 妻 / 家）
  bearer_party: PartyId; // 立替先（本来負担すべき人・口座: 夫 / 妻 / 家）
  payer_type: PayerType;
  paid_by: string | null;
  split_ratio_me: number;
  is_settled: boolean;
  settled_at?: string | null;
  source: TransactionSource;
  status: TransactionStatus;
  import_hash: string | null;
  created_at: string;
  updated_at: string;
}

export interface SettlementTransfer {
  from: PartyId;
  to: PartyId;
  amount: number;
}

export interface SettlementRecord {
  id: string;
  household_id: string;
  from_user_id: string | null;
  to_user_id: string | null;
  transfers: SettlementTransfer[];
  amount: number;
  transaction_count: number;
  note: string | null;
  settled_at: string;
}

export interface SubTask {
  id: string;
  title: string;
  done: boolean;
}

export interface TaskItem {
  id: string;
  household_id: string;
  list_type: TaskListType;
  title: string;
  assignee_id: string | null;
  due_date: string | null; // YYYY-MM-DD
  is_completed: boolean;
  completed_by: string | null;
  completed_at: string | null;
  recurrence_rule: TaskRecurrence;
  subtasks: SubTask[];
  url: string | null;
  memo: string | null;
  created_at: string;
}

export interface TaskCompletion {
  id: string;
  household_id: string;
  task_id: string | null;
  task_title: string;
  list_type: TaskListType;
  recurrence_rule: TaskRecurrence;
  completed_by: string | null;
  completed_at: string;
}

export interface NotificationLog {
  id: string;
  sentAt: string;
  recipientName: string;
  message: string;
  mode: 'manual' | 'daily_digest';
}

export interface ChatMessage {
  id: string;
  household_id: string;
  sender_user_id: string | null;
  sender_name: string;
  sender_type: 'user' | 'bot' | 'notification';
  body: string;
  action_summary?: string | null;
  source: 'app' | 'line';
  created_at: string;
}

export interface Album {
  id: string;
  household_id: string;
  title: string;
  album_date: string | null; // YYYY-MM-DD
  memo: string | null;
  google_photos_url: string | null;
  cover_photo_url: string | null;
  linked_event_id: string | null;
  linked_transaction_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AlbumPhoto {
  id: string;
  household_id: string;
  album_id: string;
  storage_path: string | null;
  photo_url: string;
  google_media_id: string | null;
  filename: string | null;
  mime_type: string | null;
  taken_at: string | null;
  caption: string | null;
  added_by: string | null;
  created_at: string;
}
