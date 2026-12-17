-- FOUNDATION-P0-29 follow-up (2026-12-17): verify the audit hash chain in ranges.
--
-- verify_audit_chain() walks a tenant's whole chain in one statement. The API
-- calls it through the Data API, whose statements stop after 8 seconds, and
-- a tenant with 141,000 audit rows took 15.7 s: verification answered 500
-- instead of a result. Audit rows can only grow (rule 18.4), so every busy
-- organization reaches this.
--
-- verify_audit_chain_range() checks at most p_limit rows after p_after_seq,
-- each as strictly as before (sequence, previous-hash link, row hash). The
-- caller starts with p_after_seq null and passes back last_seq until a range
-- returns fewer rows than asked, or a break. A range starts from the stored
-- row_hash of row p_after_seq, which the previous range has just checked
-- against its content, so the chain is verified end to end as before.
-- Read-only: no path that changes audit_logs.

create or replace function verify_audit_chain_range(p_tenant uuid, p_after_seq bigint, p_limit integer)
returns table (checked bigint, first_seq bigint, last_seq bigint, broken_at_seq bigint, reason text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r audit_logs;
  v_prev text;
  v_expected_seq bigint;
  v_checked bigint := 0;
  v_first bigint;
  v_last bigint;
  v_limit integer := least(greatest(coalesce(p_limit, 20000), 1), 50000);
begin
  if p_after_seq is null then
    select up_to_seq, last_hash into v_expected_seq, v_prev
      from audit_log_purges where tenant_id = p_tenant order by up_to_seq desc limit 1;
  else
    select a.chain_seq, a.row_hash into v_expected_seq, v_prev
      from audit_logs a where a.tenant_id = p_tenant and a.chain_seq = p_after_seq;
    if v_expected_seq is null then
      return query select 0::bigint, null::bigint, null::bigint, p_after_seq, 'range start not found: ' || p_after_seq;
      return;
    end if;
  end if;
  v_expected_seq := coalesce(v_expected_seq, 0) + 1;
  for r in
    select * from audit_logs a
     where a.tenant_id = p_tenant and a.chain_seq > coalesce(p_after_seq, -1)
     order by a.chain_seq
     limit v_limit
  loop
    v_checked := v_checked + 1;
    v_first := coalesce(v_first, r.chain_seq);
    v_last := r.chain_seq;
    if r.chain_seq <> v_expected_seq then
      return query select v_checked, v_first, v_last, r.chain_seq, 'sequence gap: expected ' || v_expected_seq || ', found ' || r.chain_seq;
      return;
    end if;
    if r.prev_hash is distinct from v_prev then
      return query select v_checked, v_first, v_last, r.chain_seq, 'previous-hash link does not match';
      return;
    end if;
    if r.row_hash <> audit_row_hash(r.prev_hash, r) then
      return query select v_checked, v_first, v_last, r.chain_seq, 'row content does not match its hash';
      return;
    end if;
    v_prev := r.row_hash;
    v_expected_seq := v_expected_seq + 1;
  end loop;
  return query select v_checked, v_first, v_last, null::bigint, null::text;
end;
$$;

revoke execute on function verify_audit_chain_range(uuid, bigint, integer) from public, anon, authenticated;
grant execute on function verify_audit_chain_range(uuid, bigint, integer) to service_role;
