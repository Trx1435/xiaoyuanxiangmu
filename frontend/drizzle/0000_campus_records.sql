CREATE TABLE campus_records (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('lost', 'found', 'repair')),
  location_id TEXT NOT NULL,
  title TEXT NOT NULL,
  details TEXT NOT NULL,
  event_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  closed_at TEXT
);
--> statement-breakpoint
CREATE INDEX campus_records_created ON campus_records (created_at DESC, id DESC);
