-- Buy-back: half of what the student actually paid (rounded to the nearest dollar, .5 up).
-- A gift (price_paid 0) still sells for $1.
CREATE OR REPLACE FUNCTION public.game_sell_item(p_tenant text, p_student text, p_class text, p_inv uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_row game_inventory%ROWTYPE;
  v_type text;
  v_name text;
  v_pay int;
  v_balance numeric;
  v_new numeric;
BEGIN
  SELECT * INTO v_row FROM game_inventory
  WHERE id = p_inv AND tenant_id = p_tenant AND student_id = p_student
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_OWNED');
  END IF;

  SELECT type, name INTO v_type, v_name FROM game_items WHERE id = v_row.item_id;
  IF v_type IS NULL OR v_type NOT IN ('FURNITURE', 'WALL', 'NEST', 'HAT', 'BACK', 'WAND', 'ROOM') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_SELLABLE');
  END IF;

  IF v_type = 'NEST' AND EXISTS (
    SELECT 1 FROM game_pets WHERE nest_inv_id = p_inv AND hatched_at IS NULL
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NEST_BUSY');
  END IF;

  v_pay := ROUND(COALESCE(v_row.price_paid, 0) / 2.0)::int;
  IF v_pay < 1 THEN
    v_pay := 1;
  END IF;

  UPDATE game_profiles SET
    equipped_wand_inv = CASE WHEN equipped_wand_inv = p_inv THEN NULL ELSE equipped_wand_inv END,
    equipped_hat_inv = CASE WHEN equipped_hat_inv = p_inv THEN NULL ELSE equipped_hat_inv END,
    equipped_back_inv = CASE WHEN equipped_back_inv = p_inv THEN NULL ELSE equipped_back_inv END,
    equipped_pet_inv = CASE WHEN equipped_pet_inv = p_inv THEN NULL ELSE equipped_pet_inv END,
    room_bg_inv = CASE WHEN room_bg_inv = p_inv THEN NULL ELSE room_bg_inv END,
    updated_at = now()
  WHERE tenant_id = p_tenant AND student_id = p_student;

  DELETE FROM game_inventory WHERE id = p_inv AND tenant_id = p_tenant AND student_id = p_student;

  IF v_pay > 0 THEN
    SELECT balance INTO v_balance FROM dollar_balances WHERE student_id = p_student FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO dollar_balances (student_id, balance) VALUES (p_student, v_pay)
      RETURNING balance INTO v_new;
    ELSE
      v_new := COALESCE(v_balance, 0) + v_pay;
      UPDATE dollar_balances SET balance = v_new, updated_at = now() WHERE student_id = p_student;
    END IF;
    INSERT INTO dollar_transactions (class_id, student_id, amount, new_balance, reason)
    VALUES (p_class, p_student, v_pay, v_new, 'Magic Shop buy-back: ' || v_name);
  ELSE
    SELECT balance INTO v_new FROM dollar_balances WHERE student_id = p_student;
  END IF;

  RETURN jsonb_build_object('ok', true, 'inventoryId', p_inv, 'payout', v_pay, 'balance', v_new, 'name', v_name);
END;
$function$;

REVOKE ALL ON FUNCTION public.game_sell_item(text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.game_sell_item(text, text, text, uuid) TO service_role;
