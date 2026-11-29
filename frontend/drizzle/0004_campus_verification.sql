ALTER TABLE campus_records ADD COLUMN item_key TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE campus_records ADD COLUMN custody_note TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE campus_accounts (
  id TEXT PRIMARY KEY,
  campus_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('member','admin')),
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
  review_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  reviewed_by TEXT REFERENCES campus_accounts(id),
  reviewed_at TEXT
);
--> statement-breakpoint
CREATE TABLE campus_sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES campus_accounts(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX campus_sessions_account ON campus_sessions (account_id);
--> statement-breakpoint
CREATE TABLE campus_claims (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES campus_records(id),
  claimant_id TEXT NOT NULL REFERENCES campus_accounts(id),
  evidence TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','handed')),
  created_at TEXT NOT NULL,
  reviewed_by TEXT REFERENCES campus_accounts(id),
  reviewed_at TEXT,
  review_note TEXT NOT NULL DEFAULT '',
  handed_by TEXT REFERENCES campus_accounts(id),
  handed_at TEXT
);
--> statement-breakpoint
CREATE INDEX campus_claims_requester ON campus_claims (claimant_id, created_at);
--> statement-breakpoint
CREATE UNIQUE INDEX campus_claims_active_request ON campus_claims (record_id,claimant_id)
  WHERE status IN ('pending','approved','handed');
--> statement-breakpoint
CREATE UNIQUE INDEX campus_claims_single_recipient ON campus_claims (record_id)
  WHERE status IN ('approved','handed');
--> statement-breakpoint
INSERT INTO campus_demo_lost_records (id, kind, location_id, title, details) VALUES
('d0000015-0000-4000-8000-000000000001','lost','mingzhi','黑色磨砂耳机盒','演示 · 图书馆出来后经过二食堂'),
('d0000016-0000-4000-8000-000000000001','found','c2','黑色亮面耳机盒','演示 · 在二食堂出口拾获'),
('d0000017-0000-4000-8000-000000000001','found','c2','黑色磨砂耳机盒','演示 · 在二食堂出口拾获'),
('d0000018-0000-4000-8000-000000000001','found','field','蓝色透明绘图尺','演示 · 体育场东侧步道拾获'),
('d0000019-0000-4000-8000-000000000001','lost','field','蓝色绘图尺','演示 · 体育场附近遗失');
