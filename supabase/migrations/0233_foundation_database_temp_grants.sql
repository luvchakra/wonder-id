-- 0233 Foundation: name the roles that may create temporary objects.
--
-- Until now every role could create temporary tables through the default
-- grant to PUBLIC. This gives the right by name to each role that exists
-- today (the app's API roles, auth, storage, pooler and platform roles),
-- leaves out the read-only reporting role, and then removes the PUBLIC
-- default. CONNECT for PUBLIC is unchanged. No stored data is touched.
--
-- The app itself creates no temporary tables; only SQL tests do, and they
-- run as postgres, which keeps the right.
--
-- Undo: grant temporary on database <current database> to public;

do $$
declare
  r record;
begin
  for r in
    select rolname from pg_roles
    where rolname not like 'pg\_%'
      and rolname <> 'wonderapps_dashboard'
  loop
    execute format('grant temporary on database %I to %I', current_database(), r.rolname);
  end loop;
  execute format('revoke temporary on database %I from public', current_database());
end
$$;
