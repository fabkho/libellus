CREATE OR REPLACE FUNCTION public.enrich_save(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_item jsonb;
  v_book jsonb := p_payload -> 'book';
  v_book_id uuid := (p_payload -> 'book' ->> 'id')::uuid;
  v_claim_token uuid := nullif(p_payload ->> 'claimToken', '')::uuid;
  v_work uuid;
  v_author uuid;
  v_authors uuid[] := '{}';
  v_pin private.book_identity_pins;
  v_pinned boolean := false;
  v_pin_work public.works;
  v_payload_work jsonb;
  v_payload_ol text;
  v_payload_wd text;
begin
  if v_book_id is not null then
    select * into v_pin from private.book_identity_pins where book_id = v_book_id;
    v_pinned := found;
  end if;

  -- Resolve and validate a pinned Book's identity before ANY shared works/authors/series write.
  -- All identifiers in the payload must agree with the pin: canonical OL work key, and Wikidata if
  -- present must be the pinned work's Wikidata item. A legacy OL key, a different OL key or another
  -- Wikidata item is rejected as a whole payload.
  if v_pinned then
    if not exists (select 1 from public.books b where b.id = v_book_id and b.owner_id is null) then
      perform private.enrich_ack(v_book_id, v_claim_token);
      return jsonb_build_object('book', null);
    end if;
    select * into v_pin_work from public.works w where w.id = v_pin.work_id;
    v_payload_work := v_book -> 'work';
    v_payload_ol := nullif(v_payload_work ->> 'openlibrary', '');
    v_payload_wd := nullif(v_payload_work ->> 'wikidata', '');
    if not coalesce((
         jsonb_typeof(v_payload_work) = 'object'
         and v_payload_ol is not null
         and v_payload_ol = v_pin.openlibrary_work_key
         and v_pin_work.openlibrary_key = v_pin.openlibrary_work_key
         and v_pin_work.wikidata_id = v_pin.wikidata_id
         and (v_payload_wd is null or v_payload_wd = v_pin.wikidata_id)
       ), false) then
      perform private.enrich_ack(v_book_id, v_claim_token);
      return jsonb_build_object(
        'book', v_book_id,
        'work', v_pin.work_id,
        'authors', (select coalesce(jsonb_agg(a.author_id order by a.position), '[]'::jsonb)
                      from public.book_authors a where a.book_id = v_book_id));
    end if;
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'authors', '[]')) loop
    v_author := private.enrich_author(v_item);
    if v_author is not null then
      v_authors := v_authors || v_author;
    end if;
  end loop;
  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'series', '[]')) loop
    perform private.enrich_series(v_item);
  end loop;
  for v_item in select * from jsonb_array_elements(coalesce(p_payload -> 'works', '[]')) loop
    perform private.enrich_work(v_item);
  end loop;

  if v_book_id is null then
    return jsonb_build_object('authors', to_jsonb(v_authors));
  end if;
  if not exists (select 1 from public.books where id = v_book_id and owner_id is null) then
    perform private.enrich_ack(v_book_id, v_claim_token);
    return jsonb_build_object('book', null);
  end if;

  if v_pinned then
    v_work := private.enrich_work(v_payload_work);
    if v_work is distinct from v_pin.work_id then
      raise exception 'pinned_work_resolution_mismatch' using errcode = '23514';
    end if;
  elsif jsonb_typeof(v_book -> 'work') = 'object' then
    v_work := private.enrich_work(v_book -> 'work');
  end if;

  if v_pinned then
    insert into public.book_works (book_id, work_id, matched_by)
    values (v_book_id, v_work, v_pin.matched_by)
    on conflict (book_id) do update
      set work_id = excluded.work_id,
          matched_by = excluded.matched_by;
  else
    delete from public.book_works where book_id = v_book_id;
    if v_work is not null then
      insert into public.book_works (book_id, work_id, matched_by)
      values (v_book_id, v_work, coalesce(v_book ->> 'matchedBy', 'openlibrary'));
    end if;
  end if;

  v_authors := '{}';
  delete from public.book_authors where book_id = v_book_id;
  for v_item in select * from jsonb_array_elements(coalesce(v_book -> 'authors', '[]')) loop
    v_author := private.enrich_author(v_item -> 'author');
    if v_author is not null then
      insert into public.book_authors (book_id, position, author_id)
      values (v_book_id, (v_item ->> 'position')::smallint, v_author)
      on conflict (book_id, position) do nothing;
      v_authors := v_authors || v_author;
      if v_work is not null then
        insert into public.work_authors (work_id, author_id, position)
        values (v_work, v_author, (v_item ->> 'position')::smallint)
        on conflict (work_id, author_id) do nothing;
      end if;
    end if;
  end loop;

  if jsonb_typeof(v_book -> 'genres') = 'array' then
    delete from public.book_genres where book_id = v_book_id;
    insert into public.book_genres (book_id, genre_id, rank, source, confidence, map_version)
    select v_book_id, g ->> 'genre', (g ->> 'rank')::smallint, g ->> 'source', (g ->> 'confidence')::real,
           (v_book ->> 'mapVersion')::integer
      from jsonb_array_elements(v_book -> 'genres') g;
  end if;

  insert into public.book_enrichment (book_id, status, sources, signals, map_version, enriched_at)
  values (v_book_id,
          coalesce(v_book ->> 'status', 'enriched'),
          array(select jsonb_array_elements_text(coalesce(v_book -> 'sources', '[]'))),
          coalesce(v_book -> 'signals', '[]'),
          (v_book ->> 'mapVersion')::integer,
          now())
  on conflict (book_id) do update
    set status = excluded.status, sources = excluded.sources, signals = excluded.signals,
        map_version = excluded.map_version, enriched_at = excluded.enriched_at;

  perform private.enrich_ack(v_book_id, v_claim_token);
  return jsonb_build_object('book', v_book_id, 'work', v_work, 'authors', to_jsonb(v_authors));
end;
$function$
;
