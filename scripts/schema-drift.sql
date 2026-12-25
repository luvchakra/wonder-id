-- The schema as a sorted list of (kind, name, definition), for
-- scripts/schema-drift.mjs. Run unchanged on a database built from
-- supabase/migrations and on the live one (read only), then compared.
-- Function bodies are compared without comments or whitespace; extension
-- versions are left out (the platform upgrades them).
with s as (select oid, nspname from pg_namespace where nspname = 'public'),
items as (
 select 'table' k, n.nspname||'.'||c.relname name, c.relkind::text||' rls='||c.relrowsecurity||' force='||c.relforcerowsecurity d
   from pg_class c join s n on n.oid=c.relnamespace where c.relkind in ('r','p','v','m','S') and n.nspname='public'
 union all
 select 'column', n.nspname||'.'||c.relname||'.'||a.attname, format_type(a.atttypid,a.atttypmod)||' nn='||a.attnotnull||' def='||coalesce(pg_get_expr(ad.adbin,ad.adrelid),'')||coalesce(' gen='||nullif(a.attgenerated::text,''),'')
   from pg_attribute a join pg_class c on c.oid=a.attrelid join s n on n.oid=c.relnamespace left join pg_attrdef ad on ad.adrelid=a.attrelid and ad.adnum=a.attnum
   where c.relkind in ('r','p','v','m') and a.attnum>0 and not a.attisdropped and n.nspname='public'
 union all
 select 'constraint', n.nspname||'.'||c.relname||'.'||co.conname, pg_get_constraintdef(co.oid)
   from pg_constraint co join pg_class c on c.oid=co.conrelid join s n on n.oid=c.relnamespace where n.nspname='public'
 union all
 select 'index', n.nspname||'.'||i.relname, pg_get_indexdef(i.oid)
   from pg_index x join pg_class i on i.oid=x.indexrelid join s n on n.oid=i.relnamespace where n.nspname='public'
 union all
 select 'policy', schemaname||'.'||tablename||'.'||policyname, permissive||' '||cmd||' roles='||roles::text||' using='||coalesce(qual,'')||' check='||coalesce(with_check,'')
   from pg_policies where schemaname in ('public','storage')
 union all
 select 'function', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
   'secdef='||p.prosecdef||' cfg='||coalesce(p.proconfig::text,'')||' acl='||coalesce(p.proacl::text,'default')||' body='||md5(regexp_replace(regexp_replace(pg_get_functiondef(p.oid), '--[^\n]*', '', 'g'), '\s+', ' ', 'g'))
   from pg_proc p join s n on n.oid=p.pronamespace where n.nspname='public' and p.prokind in ('f','p')
   and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')
 union all
 select 'trigger', n.nspname||'.'||c.relname||'.'||t.tgname, pg_get_triggerdef(t.oid)||' en='||t.tgenabled::text
   from pg_trigger t join pg_class c on c.oid=t.tgrelid join s n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname='public'
 union all
 select 'view', n.nspname||'.'||c.relname, md5(pg_get_viewdef(c.oid)) from pg_class c join s n on n.oid=c.relnamespace where c.relkind in ('v','m') and n.nspname='public'
 union all
 select 'type', n.nspname||'.'||t.typname, coalesce((select string_agg(enumlabel,',' order by enumsortorder) from pg_enum e where e.enumtypid=t.oid),t.typtype::text)
   from pg_type t join s n on n.oid=t.typnamespace where t.typtype in ('e','d') and n.nspname='public'
 union all
 select 'grant', n.nspname||'.'||c.relname, coalesce(c.relacl::text,'default') from pg_class c join s n on n.oid=c.relnamespace where c.relkind in ('r','p','v','m','S') and n.nspname='public'
 union all
 select 'extension', extname, '' from pg_extension
 union all
 select 'auth_trigger', c.relname||'.'||t.tgname, t.tgfoid::regproc::text
   from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='auth'::regnamespace and not t.tgisinternal
 union all
 select 'event_trigger', evtname, evtevent||' '||evtenabled::text||' '||(select proname from pg_proc where oid = evtfoid) from pg_event_trigger
)
select json_agg(json_build_array(k,name,regexp_replace(d,'\s+',' ','g')) order by k,name) j from items
