-- Keep a completed delivery and its cash intact when the buyer sends it back.
ALTER TABLE return_ask ADD COLUMN received_at TEXT;
ALTER TABLE return_ask ADD COLUMN received_by TEXT REFERENCES person(id);
ALTER TABLE return_ask ADD COLUMN receipt_note TEXT;
ALTER TABLE return_ask ADD COLUMN problem_id TEXT REFERENCES problem(id);
UPDATE return_ask r SET problem_id=(SELECT b.id FROM problem b WHERE b.parcel_id=r.parcel_id AND b.found LIKE 'Return requested%' ORDER BY b.opened_at DESC LIMIT 1);
CREATE INDEX return_ask_received ON return_ask(received_at) WHERE received_at IS NOT NULL;
ALTER TABLE shop_request ADD COLUMN source_id TEXT;
UPDATE shop_request SET source_id=parcel_id WHERE parcel_id IS NOT NULL;
CREATE INDEX open_statement_questions ON shop_request(merchant_id,source_id) WHERE state='open';
