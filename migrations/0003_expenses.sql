CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  title TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  paid_by_participant_id TEXT NOT NULL,
  split_participant_ids_json TEXT NOT NULL,
  created_by_participant_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  FOREIGN KEY (paid_by_participant_id) REFERENCES participants(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by_participant_id) REFERENCES participants(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_expenses_event ON expenses(event_id, created_at);

CREATE TABLE IF NOT EXISTS expense_settlements (
  event_id TEXT NOT NULL,
  transfer_key TEXT NOT NULL,
  settled_at TEXT NOT NULL,
  PRIMARY KEY (event_id, transfer_key),
  FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
);
