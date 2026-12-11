-- Heroes (picked on first visit) and wearable gear: hats and back items (wings / capes).
ALTER TABLE game_items DROP CONSTRAINT IF EXISTS game_items_type_check;
ALTER TABLE game_items ADD CONSTRAINT game_items_type_check
  CHECK (type IN ('FURNITURE', 'WALL', 'ROOM', 'WAND', 'PET', 'CLOTHING', 'HAT', 'BACK'));

ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS character_id TEXT;
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS equipped_hat_inv UUID;
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS equipped_back_inv UUID;

CREATE OR REPLACE FUNCTION game_buy_item(p_tenant TEXT, p_student TEXT, p_class TEXT, p_item TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item game_items%ROWTYPE;
  v_balance NUMERIC;
  v_new NUMERIC;
  v_inv UUID;
BEGIN
  SELECT * INTO v_item FROM game_items WHERE id = p_item AND is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_ITEM');
  END IF;

  SELECT balance INTO v_balance FROM dollar_balances WHERE student_id = p_student FOR UPDATE;
  v_balance := COALESCE(v_balance, 0);

  IF v_item.type IN ('WAND', 'PET', 'ROOM', 'HAT', 'BACK') AND EXISTS (
    SELECT 1 FROM game_inventory WHERE tenant_id = p_tenant AND student_id = p_student AND item_id = p_item
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_OWNED');
  END IF;

  IF v_balance < v_item.price THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_ENOUGH', 'balance', v_balance, 'price', v_item.price);
  END IF;

  v_new := v_balance - v_item.price;
  IF v_item.price > 0 THEN
    UPDATE dollar_balances SET balance = v_new, updated_at = now() WHERE student_id = p_student;
    INSERT INTO dollar_transactions (class_id, student_id, amount, new_balance, reason)
    VALUES (p_class, p_student, -v_item.price, v_new, 'Magic Shop: ' || v_item.name);
  END IF;

  INSERT INTO game_inventory (tenant_id, student_id, item_id, price_paid)
  VALUES (p_tenant, p_student, p_item, v_item.price)
  RETURNING id INTO v_inv;

  RETURN jsonb_build_object('ok', true, 'inventoryId', v_inv, 'balance', v_new, 'price', v_item.price);
END;
$$;

REVOKE ALL ON FUNCTION game_buy_item(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION game_buy_item(TEXT, TEXT, TEXT, TEXT) TO service_role;
