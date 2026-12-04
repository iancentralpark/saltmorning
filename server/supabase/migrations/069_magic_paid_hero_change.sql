-- Paid hero change: debit dollars and switch character_id in one transaction
CREATE OR REPLACE FUNCTION game_change_hero(p_tenant TEXT, p_student TEXT, p_class TEXT, p_from TEXT, p_hero TEXT, p_price NUMERIC)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance NUMERIC;
  v_new NUMERIC;
BEGIN
  SELECT balance INTO v_balance FROM dollar_balances WHERE student_id = p_student FOR UPDATE;
  v_balance := COALESCE(v_balance, 0);
  IF v_balance < p_price THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_ENOUGH', 'balance', v_balance, 'price', p_price);
  END IF;
  UPDATE game_profiles SET character_id = p_hero, hero_changes = COALESCE(hero_changes, 0) + 1, hero_changed_at = now(), updated_at = now()
  WHERE tenant_id = p_tenant AND student_id = p_student AND character_id IS NOT DISTINCT FROM p_from;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'BUSY');
  END IF;
  v_new := v_balance - p_price;
  UPDATE dollar_balances SET balance = v_new, updated_at = now() WHERE student_id = p_student;
  INSERT INTO dollar_transactions (class_id, student_id, amount, new_balance, reason)
  VALUES (p_class, p_student, -p_price, v_new, 'Magic Shop: Hero change');
  RETURN jsonb_build_object('ok', true, 'balance', v_new);
END;
$$;

REVOKE ALL ON FUNCTION game_change_hero(TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION game_change_hero(TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC) TO service_role;
