ALTER TABLE shop_order DROP CONSTRAINT shop_order_state_check;
ALTER TABLE shop_order ADD CONSTRAINT shop_order_state_check
  CHECK(state IN('draft','sent','accepted','changed','said_no','no_answer','confirmed','on_the_way','delivered','returned','cancelled'));
