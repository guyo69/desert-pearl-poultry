// Shapes returned by the `dashboard` database function.
export type Role = 'owner' | 'manager' | 'clerk' | 'store' | 'pos';
/** Egg grades: N normal, B big, C cracked (sellable), J jumbo / double yolk. Damaged eggs never enter stock. */
export type Item = 'N' | 'B' | 'C' | 'J';
export interface Q { n: number; b: number; c: number; j: number }

export interface Settings {
  tray_n: number; pc_n: number; tray_b: number; pc_b: number; tray_c: number; pc_c: number; pc_j: number;
  feed_buffer_kg: number; feed_buffer_bags: number; bag_kg: number; bag_price: number;
  tank_capacity_l: number; water_drop_pct: number; water_ratio_min: number; water_ratio_max: number;
  cash_tol: number; unbanked_max: number; break_tol: number; lay_drop_pts: number;
  timezone: string; go_live: string | null;
  /** first day feed eaten is expected for every house (absent on an older server) */
  feed_eaten_from?: string | null;
}
export interface Location { id: string; name: string; short: string; kind: 'farm' | 'van' | 'shop'; sort: number; closed_dow?: number[] | null }
export interface Account { id: string; name: string; kind: 'cash' | 'till' | 'paybill' | 'bank'; location_id: string | null; sort: number }
export interface House { id: string; name: string; birds_at_start: number; start_date: string; age_weeks_at_start: number; expected_lay: number; active: boolean; sort: number; breed?: string | null;
  /** What the house's water meter shows (16 Dec 2026): cubic metres (the default) or litres. */
  meter_unit?: 'm3' | 'l' }
/** A flock placed in a house: one per house at a time; placing a new one ends the one before. */
export interface Flock { id: number; house_id: string; breed: string | null; hens: number; placed_on: string; age_weeks: number; expected_lay: number;
  ended_on: string | null; end_note: string | null; note: string | null; recorded_at: string; recorded_by: string | null }
export interface Medicine { id: number; name: string; category: string; unit: string; reorder: number; active: boolean; stock: number }
/** A raw material of the farm's feed mill: kg in each tonne of feed (the recipe) and kg in the store. */
export interface RawMaterial { id: number; name: string; per_tonne: number; bag_kg: number; active: boolean; sort: number; stock: number }
export interface Supply { id: number; name: string; category: string; unit: string; reorder: number; active: boolean; stock: number }
/** Feed or medicine the store issued to a house, waiting for the production clerk to confirm. */
/** Medicine with the production clerk: what reached him from the store, what he gave the houses, his count differences. */
export interface ClerkMed { medicine_id: number; name: string; unit: string; category: string; received: number; waiting: number; given: number; adjust: number; stock: number; counted_on: string | null }
/** The last reading of a house's water meter, in litres. */
export interface Meter { house_id: string; id: number; d: string; recorded_at: string; reading: number; new_meter: boolean }
export interface StorePending { kind: 'feed' | 'med'; id: number; d: string; recorded_at: string; house: string; house_id: string | null; what: string; qty: number; unit: string; by_name: string | null }
export interface ScheduleItem { id: number; due: string; house: string; task: string; done: boolean }
/** Everyone gets names and roles; only management also gets the account-security fields. */
export interface StaffLite { id: string; display_name: string; role: Role; location_id: string | null; active: boolean; username?: string; must_change_password?: boolean; mfa_enabled?: boolean; locked?: boolean }
/** The owner's staff tool (staff-admin "list"). */
export interface StaffAdminRow extends StaffLite { username: string; must_change_password: boolean; temp_expires_at: string | null; password_changed_at: string | null; mfa_enabled: boolean; mfa_required: boolean; locked_until: string | null; created_at: string;
  /** reminders on this person's phones (v1.4.0); missing from an older staff-admin */
  reminders?: { status: 'on' | 'off' | 'blocked' | 'install' | 'not_reaching'; last_received: string | null };
  /** kept from the old email digest (repealed 3 Nov 2026); no longer shown */
  email: string | null; digest_enabled: boolean; digest_opted_out_at: string | null }
export interface Me { id: string; display_name: string; role: Role; location_id: string | null; username: string; password_changed_at: string | null; mfa_enabled: boolean; mfa_required: boolean; backup_codes_left: number }

export type StockKind = 'coll' | 'out' | 'recv' | 'sold' | 'brk' | 'adj' | 'issue';
export interface StockRow extends Q { location_id: string }
export interface StockDaily extends Q { location_id: string; d: string; kind: StockKind }
export interface Balance { account_id: string; balance: number }
export type MoneyKind = 'sale' | 'credit_paid' | 'move_in' | 'move_out' | 'fee' | 'expense' | 'variance' | 'opening';
export interface MoneyDaily { account_id: string; d: string; kind: MoneyKind; amount: number }
export interface SalesDaily extends Q { location_id: string; d: string; cnt: number; value: number; list_value: number; cash: number; till: number; paybill: number; credit?: number; imported: boolean }
export interface BreakageDaily { location_id: string; d: string; transit: boolean; qty: number }
export interface ReceivedDaily { location_id: string; d: string; sent: number; recv: number }
export interface FarmDaily extends Q { house_id: string; d: string; dmg: number; deaths: number; hens: number }
export interface FeedDaily { d: string; kind: 'in' | 'use' | 'adjust'; kg: number }
export interface WaterDaily { d: string; house_id: string; litres: number }
export interface Transfer {
  id: number; d: string; recorded_at: string; from_loc: string; to_loc: string;
  sent_n: number; sent_b: number; sent_c: number; sent_j: number; status: 'in_transit' | 'received'; note: string | null;
}
export interface StockCount { id: number; location_id: string; kind: 'open' | 'close' | 'opening_balance'; d: string; recorded_at: string; cnt_n: number; cnt_b: number; cnt_c: number; cnt_j: number; adj_n: number; adj_b: number; adj_c: number; adj_j: number;
  /** starting stock set by the farm manager at this count (2 Dec 2026): stock from before the app, not a variance */
  base_n?: number; base_b?: number; base_c?: number; base_j?: number; base_note?: string | null }
export interface CashCount { id: number; location_id: string; counted: number; expected: number; diff: number; recorded_at: string }
export interface Notice { id: number; created_at: string; sev: Sev; title: string; body: string; to_roles: Role[]; location_id: string | null; kind: string | null; read: boolean }
export interface Credit { location_id: string; customer: string; owed: number; since: string; sales: number; last_paid: string | null }
export type Sev = 'red' | 'orange' | 'amber' | 'info';

export interface Dashboard {
  today: string; from: string; server_time: string; version?: number;
  me: Me; settings: Settings;
  locations: Location[]; accounts: Account[]; houses: House[]; medicines: Medicine[]; schedule: ScheduleItem[]; staff: StaffLite[];
  stock: StockRow[]; stock_daily: StockDaily[];
  balances: Balance[]; money_daily: MoneyDaily[];
  sales_daily: SalesDaily[]; breakage_daily: BreakageDaily[]; received_daily: ReceivedDaily[];
  farm_daily: FarmDaily[]; feed_daily: FeedDaily[]; feed_stock: number;
  water_daily: WaterDaily[]; /** litres: the level now (last reading less water drunk since) */
  tank: { litres: number; reading?: number; drunk_since?: number; recorded_at: string; d: string } | null; tank_daily: { d: string; litres: number }[];
  transit: Transfer[]; counts_today: StockCount[]; cash_counts_today: CashCount[];
  /** who still owes at each outlet (absent on an older server) */
  credits?: Credit[];
  /** the farm store (absent on an older server) */
  supplies?: Supply[]; store_pending?: StorePending[];
  /** the feed mill (absent on an older server) */
  /** every flock, current and earlier (absent on an older server) */
  flocks?: Flock[];
  raw?: RawMaterial[]; mill_daily?: { d: string; tonnes: number; batches: number }[];
  /** per house per day: feed the store issued and feed recorded eaten; feed left in each house since feed_eaten_from (absent on an older server) */
  feed_houses?: { d: string; house_id: string; issued: number; eaten: number }[];
  feed_left?: { house_id: string; kg: number }[];
  /** feed with the production clerk (2 Dec 2026): received from the store since feed eaten began, eaten by the houses, issued today, still to confirm */
  feed_pool?: { from: string; received: number; eaten: number; issued_today: number; waiting: number } | null;
  /** 3 Dec 2026: medicine with the production clerk, each house's water meter, the last feed store count */
  clerk_meds?: ClerkMed[];
  meters?: Meter[];
  /** starting: the count that starts the feed book (16 Dec 2026, absent on an older server) */
  feed_count?: { id: number; d: string; recorded_at: string; counted: number; diff: number; starting?: boolean | null; by_name: string | null } | null;
  notifications: Notice[];
}

export interface ActivityRow {
  kind: 'collect' | 'mort' | 'feed' | 'water' | 'med' | 'xfer' | 'sale' | 'brk' | 'count' | 'issue' | 'money' | 'cash' | 'credit' | 'supply' | 'confirm' | 'raw' | 'mill' | 'flock' | 'eaten' | 'meter' | 'cmed';
  id: number; d: string; recorded_at: string; by_name: string | null; by_role: Role | null;
  location_id: string | null; voided: boolean; data: Record<string, any>;
}

/** shop_day(): one line of the shop's daily book, filled in from the records. */
export interface ShopDay {
  date: string; location_id: string;
  opening: Q; book_closing: Q;
  received: Q & { dmg: number; count: number }; pending: number;
  sent: Q; issued: Q; damaged: Q;
  sales: Q & { value: number; cash: number; till: number; paybill: number; count: number };
  counted: (Q & { kind: 'open' | 'close'; recorded_at: string }) | null;
}
