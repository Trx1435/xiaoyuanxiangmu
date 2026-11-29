CREATE TABLE lost_tracker_cases (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'demo' CHECK (scope = 'demo'),
  query TEXT NOT NULL,
  item_key TEXT NOT NULL,
  color TEXT NOT NULL,
  finish TEXT NOT NULL,
  first_place TEXT NOT NULL,
  last_place TEXT NOT NULL,
  event_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  closed_at TEXT
);
--> statement-breakpoint
CREATE INDEX lost_tracker_cases_owner ON lost_tracker_cases (owner_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE lost_tracker_intakes (
  case_id TEXT NOT NULL REFERENCES lost_tracker_cases (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  item_key TEXT NOT NULL,
  color TEXT NOT NULL,
  finish TEXT NOT NULL,
  found_at TEXT NOT NULL,
  custody_at TEXT NOT NULL,
  event_date TEXT NOT NULL,
  proof_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (case_id, id)
);
--> statement-breakpoint
CREATE TABLE lost_tracker_matches (
  case_id TEXT NOT NULL,
  intake_id TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('candidate', 'excluded')),
  evidence TEXT NOT NULL,
  score INTEGER NOT NULL,
  claim_hash TEXT,
  claim_expires TEXT,
  verified_at TEXT,
  handed_over_at TEXT,
  PRIMARY KEY (case_id, intake_id),
  FOREIGN KEY (case_id, intake_id) REFERENCES lost_tracker_intakes (case_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE lost_tracker_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT NOT NULL REFERENCES lost_tracker_cases (id) ON DELETE CASCADE,
  event_key TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (case_id, event_key)
);
