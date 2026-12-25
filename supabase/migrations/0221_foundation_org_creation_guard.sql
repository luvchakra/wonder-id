-- ID-27 (gap review 2026-12-24): any signed-in account could call
-- create_tenant_with_owner() straight through the REST API, as often as it
-- liked, and an organization made that way had no audit event (only the app
-- action wrote one). Now the database itself:
--   * allows at most 10 new organizations per account in any 24 hours
--     (the most anyone has made in a day so far is 8), and
--   * writes the `tenant.created` audit event in the same transaction, so
--     every path, the app's or a direct call, leaves one (#11).
-- The app no longer writes its own `tenant.created` event, so there is one
-- per organization. Signatures and grants are unchanged (backward
-- compatible, #13). Platform-created organizations use their own path
-- (platform.tenant_created) and are not affected.

create or replace function create_tenant_with_owner(tenant_name text, tenant_slug text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := auth.uid();
  new_tenant_id uuid;
  super_admin_role_id uuid;
  recent int;
  reason text := nullif(current_setting('wonderid.tenant_created_reason', true), '');
  environment text := nullif(current_setting('wonderid.tenant_environment', true), '');
begin
  if caller is null then
    raise exception 'Must be authenticated to create a tenant';
  end if;

  -- One creation at a time per account, so the count below cannot be raced.
  perform pg_advisory_xact_lock(hashtextextended('create-tenant:' || caller::text, 0));
  select count(*) into recent
  from tenant_memberships m
  join tenants t on t.id = m.tenant_id
  where m.user_id = caller and t.created_at > now() - interval '24 hours';
  if recent >= 10 then
    raise exception 'Too many organizations created from this account today. Try again tomorrow.' using errcode = 'P0429';
  end if;

  insert into tenants (name, slug) values (tenant_name, tenant_slug)
  returning id into new_tenant_id;

  insert into tenant_settings (tenant_id) values (new_tenant_id);

  insert into tenant_memberships (tenant_id, user_id, status)
  values (new_tenant_id, caller, 'active');

  select id into super_admin_role_id
  from roles where tenant_id is null and name = 'TENANT_SUPER_ADMIN';

  insert into user_roles (tenant_id, user_id, role_id)
  values (new_tenant_id, caller, super_admin_role_id);

  insert into audit_logs (tenant_id, actor_id, actor_type, action, object_type, object_id, outcome, metadata)
  values (
    new_tenant_id, caller, 'user', 'tenant.created', 'tenant', new_tenant_id::text, 'success',
    jsonb_strip_nulls(jsonb_build_object(
      'slug', tenant_slug,
      'automatic', reason = 'first_sign_in',
      'reason', reason,
      'environment', environment
    ))
  );

  return new_tenant_id;
end;
$$;

-- Same body as 0157, plus the environment for the audit event above.
create or replace function create_tenant_with_owner(tenant_name text, tenant_slug text, p_environment text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  new_id uuid;
begin
  if p_environment not in ('production', 'development', 'test', 'staging') then
    raise exception 'environment must be production, development, test or staging' using errcode = '22023';
  end if;
  perform set_config('wonderid.tenant_environment', p_environment, true);
  new_id := create_tenant_with_owner(tenant_name, tenant_slug);
  perform set_config('wonderid.tenant_environment', '', true);
  insert into platform_tenants (tenant_id, environment) values (new_id, p_environment)
  on conflict (tenant_id) do update set environment = excluded.environment;
  return new_id;
end
$$;

-- Same bodies as 0107 and 0157, marking the audit event as automatic.
create or replace function create_first_tenant_for_current_user(tenant_name text, tenant_slug text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  caller uuid := auth.uid();
  new_id uuid;
begin
  if caller is null then
    raise exception 'Must be authenticated to create a tenant';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('first-tenant:' || caller::text, 0));
  if exists (select 1 from tenant_memberships where user_id = caller)
     or exists (select 1 from platform_admins where user_id = caller) then
    return null;
  end if;
  perform set_config('wonderid.tenant_created_reason', 'first_sign_in', true);
  new_id := create_tenant_with_owner(tenant_name, tenant_slug);
  perform set_config('wonderid.tenant_created_reason', '', true);
  return new_id;
end;
$$;

create or replace function create_first_tenant_for_current_user(tenant_name text, tenant_slug text, p_environment text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  caller uuid := auth.uid();
  new_id uuid;
begin
  if caller is null then
    raise exception 'Must be authenticated to create a tenant';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('first-tenant:' || caller::text, 0));
  if exists (select 1 from tenant_memberships where user_id = caller)
     or exists (select 1 from platform_admins where user_id = caller) then
    return null;
  end if;
  perform set_config('wonderid.tenant_created_reason', 'first_sign_in', true);
  new_id := create_tenant_with_owner(tenant_name, tenant_slug, p_environment);
  perform set_config('wonderid.tenant_created_reason', '', true);
  return new_id;
end
$$;

-- Grants as before (create or replace keeps them; restated for clarity).
revoke execute on function create_tenant_with_owner(text, text) from public, anon;
revoke execute on function create_tenant_with_owner(text, text, text) from public, anon;
revoke execute on function create_first_tenant_for_current_user(text, text) from public, anon;
revoke execute on function create_first_tenant_for_current_user(text, text, text) from public, anon;
grant execute on function create_tenant_with_owner(text, text) to authenticated;
grant execute on function create_tenant_with_owner(text, text, text) to authenticated;
grant execute on function create_first_tenant_for_current_user(text, text) to authenticated;
grant execute on function create_first_tenant_for_current_user(text, text, text) to authenticated;
