ALTER TABLE campus_records ADD COLUMN pickup_policy TEXT NOT NULL DEFAULT '' CHECK (pickup_policy IN ('','ordinary','protected'));
--> statement-breakpoint
ALTER TABLE campus_records ADD COLUMN pickup_point_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE campus_records ADD COLUMN pickup_assessment TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE campus_accounts ADD COLUMN contact_phone TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE campus_pickups (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES campus_records(id),
  account_id TEXT NOT NULL REFERENCES campus_accounts(id),
  phone TEXT NOT NULL,
  point_id TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL CHECK (mode IN ('self','reviewed')),
  handled_by TEXT REFERENCES campus_accounts(id),
  created_at TEXT NOT NULL,
  returned_at TEXT
);
--> statement-breakpoint
CREATE UNIQUE INDEX campus_pickups_record_active ON campus_pickups(record_id) WHERE returned_at IS NULL;
--> statement-breakpoint
CREATE TABLE campus_pickup_appeals (
  id TEXT PRIMARY KEY,
  pickup_id TEXT NOT NULL REFERENCES campus_pickups(id),
  applicant_id TEXT NOT NULL REFERENCES campus_accounts(id),
  explanation TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','return_requested','returned','closed')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  handled_at TEXT,
  handled_by TEXT REFERENCES campus_accounts(id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX campus_pickup_appeals_active ON campus_pickup_appeals(pickup_id,applicant_id)
  WHERE status IN ('pending','return_requested');
