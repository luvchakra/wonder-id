-- Feedback / complaints (0236). Rollback-only: run as a role that can switch
-- to service_role, anon and authenticated.
begin;

-- Browsers' roles can't read or write it; neither can the portal's role.
do $$
begin
  if has_table_privilege('anon', 'public.customer_feedback', 'select') or has_table_privilege('authenticated', 'public.customer_feedback', 'select')
     or has_table_privilege('anon', 'public.customer_feedback', 'insert') or has_table_privilege('authenticated', 'public.customer_feedback', 'insert') then
    raise exception 'customer_feedback is open to a browser role';
  end if;
  if exists (select 1 from pg_roles where rolname = 'wonderapps_dashboard') and has_table_privilege('wonderapps_dashboard', 'public.customer_feedback', 'select') then
    raise exception 'the portal role can read customer_feedback';
  end if;
end $$;

set local role anon;
do $$
begin
  insert into public.customer_feedback (kind, message, email) values ('feedback', 'hi', 'a@example.test');
  raise exception 'anon inserted feedback';
exception when insufficient_privilege then null;
end $$;
reset role;

set local role service_role;
insert into public.customer_feedback (kind, message, email, page) values ('feedback', 'Nice', 'ada@example.test', '/sign-in');
insert into public.customer_feedback (kind, message, user_id) values ('complaint', 'Broken', '00000000-0000-4000-8000-00000000f001');

do $$
begin
  begin
    insert into public.customer_feedback (kind, message, email) values ('praise', 'x', 'a@example.test');
    raise exception 'unknown kind accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.customer_feedback (kind, message) values ('feedback', 'no one to answer');
    raise exception 'submission with no email and no account accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.customer_feedback (kind, message, email) values ('feedback', '   ', 'a@example.test');
    raise exception 'blank message accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.customer_feedback (kind, message, email, page) values ('feedback', 'x', 'a@example.test', 'https://evil.example');
    raise exception 'a non-path page accepted';
  exception when check_violation then null;
  end;
  if (select count(*) from public.customer_feedback where email = 'ada@example.test' or user_id = '00000000-0000-4000-8000-00000000f001') <> 2 then
    raise exception 'valid submissions not stored';
  end if;
end $$;

rollback;
