CREATE TABLE campus_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  revision INTEGER NOT NULL,
  updated_by TEXT NOT NULL REFERENCES campus_accounts(id),
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
ALTER TABLE campus_records ADD COLUMN staff_status TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE campus_records ADD COLUMN staff_note TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE campus_records ADD COLUMN staff_revision INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE campus_operations_log (
  id TEXT PRIMARY KEY,
  target TEXT NOT NULL,
  action TEXT NOT NULL,
  note TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES campus_accounts(id),
  created_at TEXT NOT NULL
);
--> statement-breakpoint
ALTER TABLE campus_accounts ADD COLUMN suspended_at TEXT;
