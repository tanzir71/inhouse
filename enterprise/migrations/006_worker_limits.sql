-- Preserve a terminal state when the last delivery attempt expires.
ALTER TABLE delivery_queue ADD COLUMN failed_at TEXT;
UPDATE delivery_queue SET failed_at=next_at WHERE sent_at IS NULL AND tries>=5;
DROP INDEX pending_delivery;
CREATE INDEX pending_delivery ON delivery_queue(next_at,created_at)
  WHERE sent_at IS NULL AND failed_at IS NULL;
CREATE INDEX tracking_active_code ON track_code(parcel_id,rowid DESC);
CREATE INDEX visible_shop_references ON parcel(lower(their_number),merchant_id,made_at)
  WHERE hidden=0 AND closed_at IS NULL;
CREATE INDEX news_history ON shop_news_sent(shop_news_id,id DESC);
CREATE INDEX public_look_cleanup ON public_look(at);
CREATE INDEX throttle_cleanup ON throttle(at);
CREATE INDEX conflict_review ON edit_conflict(at) WHERE done_at IS NULL;
