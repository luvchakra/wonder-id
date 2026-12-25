-- ID-11 (gap review, Dec 2026): 16 SECURITY DEFINER functions in `public`
-- can be called by any signed-in user through the REST API. Each was
-- checked. 14 stay open on purpose, because the app calls them as the
-- signed-in user or RLS policies call them, and each only answers about the
-- caller (auth.uid()) or checks ownership itself:
--
--   current_tenant_ids()            used by 166 RLS policies; the caller's own active memberships
--   has_tenant_permission(uuid,text) used by 20 RLS policies; the caller's own permission in an org they belong to
--   my_memberships()                called by my_access_context() (runs as the caller); the caller's own memberships
--   my_session_policy()             proxy.ts; the caller's own session limits
--   my_organization_environments()  shell colours; the caller's own memberships
--   my_managed_organizations()      Manage organizations page; only organizations the caller owns
--   owner_rename_organization(...)  refuses anyone but the organization's owner (42501)
--   owner_set_organization_disabled(...) refuses anyone but the owner; cannot undo a WonderID suspension
--   tenant_slug_available(text)     create-organization form; says only whether an address is free
--   create_tenant_with_owner(2 and 3 args), create_first_tenant_for_current_user(2 and 3 args)
--                                   self-service sign-up; the caller becomes owner of a new organization only,
--                                   10 per account per day and audited by the database (0221)
--   resolve_tenant_host(text,text)  also anon: an organization's sign-in page must find the organization
--                                   from its address before anyone signs in; returns id, name, slug, status
--
-- Restricted here:
--   * is_organization_owner(uuid): only other SECURITY DEFINER functions
--     call it (they run as the owner role), so signed-in users no longer
--     need to call it directly.
--   * my_tenant_environments(): replaced by my_organization_environments()
--     in 0159; nothing calls it.
--   * create_tenant_with_owner(): the database now enforces the app's name
--     rule (1 to 80 characters after trimming), so a direct API call cannot
--     create an organization with an empty or oversized name. The app already
--     refuses these; first-sign-in names are at most 75 characters.
--
-- Signatures are unchanged (backward compatible, #13). service_role and the
-- function owner keep every grant.

revoke execute on function is_organization_owner(uuid) from authenticated;
revoke execute on function my_tenant_environments() from authenticated;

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

  if char_length(btrim(coalesce(tenant_name, ''))) not between 1 and 80 then
    raise exception 'the organization name is 1 to 80 characters' using errcode = '22023';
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

revoke execute on function create_tenant_with_owner(text, text) from public, anon;
grant execute on function create_tenant_with_owner(text, text) to authenticated;
