-- Search deliberately runs as the caller. Listing grants and RLS govern
-- both matching and counts, including when a viewer has blocked a seller.
alter table public.listings
  add column course_code text
    check (course_code ~ '^[A-Z]{2,12} [0-9]{4}[A-Z]{0,2}$');

-- The old guest column list continues to work when the new column is present.
grant select (course_code) on public.listings to anon, authenticated;
-- Also support deployments that restrict authenticated writes by column.
grant insert (course_code), update (course_code) on public.listings to authenticated;

-- Keep the vector in the index so normal listing reads carry no search data.
create schema listing_search;
revoke all on schema listing_search from public;
grant usage on schema listing_search to anon, authenticated, service_role;

create function listing_search.course_tokens(value text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select regexp_replace(coalesce(value, ''),
    '\m([a-z]{2,12})[[:space:]-]*([0-9]{4}[a-z]{0,2})\M',
    '\1 \2 \1\2', 'gi')
$$;

create function listing_search.document(title text, category text, code text, description text)
returns tsvector language sql immutable parallel safe set search_path = '' as $$
  select
    setweight(to_tsvector('simple'::regconfig, listing_search.course_tokens(title)), 'A') ||
    setweight(to_tsvector('simple'::regconfig,
      case when category = 'Textbooks' then listing_search.course_tokens(code) else '' end), 'B') ||
    setweight(to_tsvector('simple'::regconfig, coalesce(category, 'Other')), 'C') ||
    setweight(to_tsvector('simple'::regconfig, listing_search.course_tokens(description)), 'D')
$$;

revoke all on function listing_search.course_tokens(text), listing_search.document(text, text, text, text) from public;
grant execute on function listing_search.course_tokens(text), listing_search.document(text, text, text, text)
  to anon, authenticated, service_role;

create index listings_active_search_document_idx on public.listings
  using gin (listing_search.document(title, category, course_code, description)) where status = 'active';

-- Reuse the listing content blocklist on the new field. Clear the course on
-- category changes in the same write, including changes from old app builds.
create function listing_search.enforce_course_code()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.category is distinct from 'Textbooks' then
    new.course_code := null;
  elsif public.contains_banned_term(new.course_code) then
    raise exception 'This listing contains language that isn''t allowed on Axis. Please reword it and try again.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function listing_search.enforce_course_code() from public;
create trigger trg_listings_course_code
  before insert or update of course_code, category on public.listings
  for each row execute function listing_search.enforce_course_code();

-- Only IDs and public course metadata are returned. Clients can hydrate the
-- IDs under their existing grants. Keep the ranking and filters here so a
-- future search alert can share the same matching contract.
create function public.search_listings(
  p_query text default '',
  p_categories text[] default null,
  p_price_min numeric default null,
  p_price_max numeric default null,
  p_condition text default null,
  p_sort text default 'relevance',
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (listing_id uuid, course_code text, fuzzy boolean)
language plpgsql stable security invoker
set search_path = ''
set pg_trgm.word_similarity_threshold = '0.48'
as $$
declare
  query_text text := lower(btrim(left(coalesce(p_query, ''), 120)));
  course_query text := regexp_replace(query_text, '^([a-z]{2,12})[[:space:]-]+([0-9]{1,4}[a-z]{0,2})$', '\1\2');
  terms tsquery;
  spaced_terms tsquery;
  phrase text := '%' || replace(replace(replace(query_text, chr(92), chr(92) || chr(92)),
    '%', chr(92) || '%'), '_', chr(92) || '_') || '%';
  own_ids uuid[] := '{}';
begin
  -- Anon does not have permission to refer to seller_id, even in a
  -- predicate. Only prepare this statement when acting for a signed-in user.
  if (select auth.uid()) is not null and current_user <> 'anon' then
    select array(select l.id from public.listings l
      where l.seller_id = (select auth.uid()) and l.status = 'active') into own_ids;
  end if;

  -- Only alphanumeric tokens reach the tsquery grammar.
  select to_tsquery('simple', string_agg(word || ':*', ' & ')) into terms
    from regexp_split_to_table(course_query, '[^[:alnum:]]+') word where word <> '';

  if course_query ~ '^[a-z]{2,12}[0-9]{1,4}[a-z]{0,2}$' then
    spaced_terms := to_tsquery('simple',
      regexp_replace(course_query, '^([a-z]+)([0-9]+[a-z]*)$', '\1:* & \2:*'));
  end if;

  return query
    with eligible as not materialized (
      select l.id, l.title, l.description, l.created_at,
        listing_search.document(l.title, l.category, l.course_code, l.description) as search_document,
        coalesce(l.category, 'Other') as category,
        case when l.category = 'Textbooks' then l.course_code end as code,
        case when l.is_trade then null when l.is_free then 0 else l.price end as price
      from public.listings l
      where l.status = 'active' and l.id <> all(own_ids)
        and (coalesce(cardinality(p_categories), 0) = 0 or coalesce(l.category, 'Other') = any(p_categories))
        and (p_condition is null or l.condition = p_condition)
        and (p_price_min is null or (not l.is_trade and (case when l.is_free then 0 else l.price end) >= p_price_min))
        and (p_price_max is null or (not l.is_trade and (case when l.is_free then 0 else l.price end) <= p_price_max))
    ), exact as materialized (
      select e.id, e.code, e.price, e.created_at, false as fuzzy,
        case
          when e.title ilike phrase or ts_filter(e.search_document, '{A}') @@ terms
            or ts_filter(e.search_document, '{A}') @@ spaced_terms then 4
          when ts_filter(e.search_document, '{B}') @@ terms then 3
          when ts_filter(e.search_document, '{C}') @@ terms then 2
          else 1
        end as weight,
        coalesce(ts_rank(e.search_document, terms), 0) as rank
      from eligible e
      where query_text = '' or e.search_document @@ terms or e.search_document @@ spaced_terms
        or e.title ilike phrase or e.description ilike phrase
    ), matches as (
      select * from exact
      union all
      select e.id, e.code, e.price, e.created_at, true, 0,
        greatest(extensions.word_similarity(query_text, e.title),
          extensions.word_similarity(query_text, e.category),
          extensions.word_similarity(query_text, e.description),
          extensions.word_similarity(course_query, replace(e.code, ' ', '')))
      from eligible e
      where not exists (select 1 from exact)
        and char_length(query_text) >= 4 and query_text ~ '[[:alpha:]]'
        and (query_text operator(extensions.<%) e.title or
          query_text operator(extensions.<%) e.category or
          query_text operator(extensions.<%) e.description or
          course_query operator(extensions.<%) replace(e.code, ' ', ''))
    )
    select m.id, m.code, m.fuzzy
    from matches m
    order by
      case when p_sort = 'price_asc' then m.price end asc nulls last,
      case when p_sort = 'price_desc' then m.price end desc nulls last,
      case when coalesce(p_sort, 'relevance') not in ('newest', 'price_asc', 'price_desc') then m.weight end desc,
      case when coalesce(p_sort, 'relevance') not in ('newest', 'price_asc', 'price_desc') then m.rank end desc,
      m.created_at desc, m.id
    limit least(100, greatest(1, coalesce(p_limit, 20)))
    offset greatest(0, coalesce(p_offset, 0));
end;
$$;

create function public.listing_category_counts()
returns table (category text, item_count integer)
language plpgsql stable security invoker
set search_path = ''
as $$
declare
  own_ids uuid[] := '{}';
begin
  if (select auth.uid()) is not null and current_user <> 'anon' then
    select array(select l.id from public.listings l
      where l.seller_id = (select auth.uid()) and l.status = 'active') into own_ids;
  end if;

  return query
    select coalesce(l.category, 'Other'), count(*)::integer
    from public.listings l
    where l.status = 'active' and l.id <> all(own_ids)
    group by coalesce(l.category, 'Other');
end;
$$;

revoke all on function public.search_listings(text, text[], numeric, numeric, text, text, integer, integer) from public;
revoke all on function public.listing_category_counts() from public;
grant execute on function public.search_listings(text, text[], numeric, numeric, text, text, integer, integer) to anon, authenticated, service_role;
grant execute on function public.listing_category_counts() to anon, authenticated;
