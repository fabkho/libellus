-- The catalog query behind `pnpm schema:snapshot` (scripts/schema-snapshot/run.mjs).
-- Read-only. Returns ONE json array [{path, content}, ...]: every file of
-- supabase/schema-snapshot/, sorted by path. No OIDs, no timestamps, no versions.
-- Runs against the local stack (CI, dev) and, read-only, against production (release drift check).
with
  roles(role_name) as (values ('anon'), ('authenticated'), ('service_role')),
  -- The app's own schemas. `private` is the half members never reach directly (the sweep
  -- functions, the queues, the search index); `storage` and `auth` are the platform's, but the
  -- policies on their tables and the triggers on them are ours.
  app_schemas(schema_name) as (values ('public'), ('private')),
  -- Objects whose privileges and policies are worth recording (platform tables included).
  own_schemas(schema_name) as (values ('public'), ('private'), ('storage')),
  -- Where a trigger of ours may sit: our tables, and the platform's that carry one of ours
  -- (auth.users on a new member, storage.objects on an avatar).
  trigger_schemas(schema_name) as (values ('public'), ('private'), ('storage'), ('auth')),
  app_ns as (select n.oid, n.nspname from pg_namespace n join app_schemas s on s.schema_name = n.nspname),
  own_ns as (select n.oid, n.nspname from pg_namespace n join own_schemas s on s.schema_name = n.nspname),
  trigger_ns as (select n.oid, n.nspname from pg_namespace n join trigger_schemas s on s.schema_name = n.nspname),
  ext_objs as (select objid from pg_depend where deptype = 'e'),
  rels as (
    select c.oid, c.relname, c.relkind, c.relowner, c.relacl, c.reloptions, c.relrowsecurity, c.relforcerowsecurity,
           n.nspname, format('%I.%I', n.nspname, c.relname) as qname
      from pg_class c
      join own_ns n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p', 'v', 'm')
       and c.oid not in (select objid from ext_objs)
  ),
  app_rels as (select * from rels where nspname in (select schema_name from app_schemas)),
  -- grantee 0 is PUBLIC
  fmt_grantee as (select 0::oid as oid, 'public'::text as name
                  union all select r.oid, r.rolname from pg_roles r where r.rolname in (select role_name from roles)),

  -- ---------------------------------------------------------------- domains
  -- Which domain each function is filed under: scripts/schema-snapshot/domains.json, whole and in
  -- the same order. Inlined rather than read from the file because this query has to stay one
  -- self-contained file: the release drift check runs it through
  -- 'supabase db query --remote --read-only', which reads this file and nothing beside it.
  -- web/tests/schema-domains.test.ts keeps the two equal (the file, this list, and one folder per
  -- domain in the committed snapshot).
  domains(fname, domain) as (values
    -- catalogue
    ('private.book_search_sync', 'catalogue'),
    ('private.book_shown', 'catalogue'),
    ('private.book_work_key', 'catalogue'),
    ('private.books_clear_cover_key', 'catalogue'),
    ('private.books_no_client_description', 'catalogue'),
    ('private.catalogue_title_forms', 'catalogue'),
    ('private.cover_allowed', 'catalogue'),
    ('private.cover_artwork', 'catalogue'),
    ('private.cover_shown', 'catalogue'),
    ('private.cover_storable', 'catalogue'),
    ('private.default_link_templates', 'catalogue'),
    ('private.description_shown', 'catalogue'),
    ('private.drop_split_volumes', 'catalogue'),
    ('private.enrich_ack', 'catalogue'),
    ('private.enrich_author', 'catalogue'),
    ('private.enrich_series', 'catalogue'),
    ('private.enrich_work', 'catalogue'),
    ('private.guard_pinned_book', 'catalogue'),
    ('private.guard_pinned_book_work', 'catalogue'),
    ('private.link_templates_valid', 'catalogue'),
    ('private.repair_book_work_identity', 'catalogue'),
    ('private.set_edition_page_count', 'catalogue'),
    ('private.work_books', 'catalogue'),
    ('public.author_by_key', 'catalogue'),
    ('public.author_name_key', 'catalogue'),
    ('public.author_page', 'catalogue'),
    ('public.author_surname_key', 'catalogue'),
    ('public.authors_by_ref', 'catalogue'),
    ('public.book_authors_for', 'catalogue'),
    ('public.book_authors_of', 'catalogue'),
    ('public.book_genres', 'catalogue'),
    ('public.book_search_query', 'catalogue'),
    ('public.book_search_text', 'catalogue'),
    ('public.book_series_info', 'catalogue'),
    ('public.catalogue_book_for', 'catalogue'),
    ('public.catalogue_check_claim', 'catalogue'),
    ('public.catalogue_check_failed', 'catalogue'),
    ('public.catalogue_check_mismatch', 'catalogue'),
    ('public.catalogue_check_miss', 'catalogue'),
    ('public.catalogue_check_release', 'catalogue'),
    ('public.catalogue_check_save', 'catalogue'),
    ('public.catalogue_check_status', 'catalogue'),
    ('public.enrich_backfill', 'catalogue'),
    ('public.enrich_claim', 'catalogue'),
    ('public.enrich_claim_with_token', 'catalogue'),
    ('public.enrich_failed', 'catalogue'),
    ('public.enrich_failed_with_token', 'catalogue'),
    ('public.enrich_request', 'catalogue'),
    ('public.enrich_save', 'catalogue'),
    ('public.enrich_save_genres', 'catalogue'),
    ('public.enrich_stale_authors', 'catalogue'),
    ('public.fill_book_covers', 'catalogue'),
    ('public.goodreads_rating', 'catalogue'),
    ('public.isbn_valid', 'catalogue'),
    ('public.match_text', 'catalogue'),
    ('public.mute_series', 'catalogue'),
    ('public.muted_series_list', 'catalogue'),
    ('public.my_works', 'catalogue'),
    ('public.next_in_series', 'catalogue'),
    ('public.owner_book_for_isbn', 'catalogue'),
    ('public.owner_book_update', 'catalogue'),
    ('public.search_books', 'catalogue'),
    ('public.series_works', 'catalogue'),
    ('public.set_link_templates', 'catalogue'),
    ('public.started_and_muted_series', 'catalogue'),
    ('public.started_series', 'catalogue'),
    ('public.started_series_core', 'catalogue'),
    ('public.started_series_items', 'catalogue'),
    ('public.unmute_series', 'catalogue'),
    ('public.work_card', 'catalogue'),
    ('public.work_title_key', 'catalogue'),
    -- social
    ('private.activity_on_entry', 'social'),
    ('private.activity_on_session', 'social'),
    ('private.activity_quiet', 'social'),
    ('private.allowed_likes', 'social'),
    ('private.blocked_either', 'social'),
    ('private.can_see_note', 'social'),
    ('private.circle_of', 'social'),
    ('private.finished_same_book', 'social'),
    ('private.guard_notes_room_identity', 'social'),
    ('private.like_allowed', 'social'),
    ('private.like_count', 'social'),
    ('private.liked_by', 'social'),
    ('private.likes_on_block', 'social'),
    ('private.likes_on_follow_end', 'social'),
    ('private.member_card', 'social'),
    ('private.member_follow_counts', 'social'),
    ('private.member_name', 'social'),
    ('private.member_topic', 'social'),
    ('private.mutual_friends', 'social'),
    ('private.my_social_json', 'social'),
    ('private.note_author_seen', 'social'),
    ('private.note_chapter', 'social'),
    ('private.note_json', 'social'),
    ('private.note_level', 'social'),
    ('private.note_photo_attached', 'social'),
    ('private.note_photo_ext', 'social'),
    ('private.note_photo_gone', 'social'),
    ('private.note_photo_parts', 'social'),
    ('private.note_photo_path', 'social'),
    ('private.note_photo_readable', 'social'),
    ('private.note_photo_seen', 'social'),
    ('private.note_photo_writable', 'social'),
    ('private.note_quote', 'social'),
    ('private.note_rate', 'social'),
    ('private.note_voice_attached', 'social'),
    ('private.note_voice_gone', 'social'),
    ('private.note_voice_parts', 'social'),
    ('private.note_voice_path', 'social'),
    ('private.note_voice_readable', 'social'),
    ('private.note_voice_writable', 'social'),
    ('private.notes_lock', 'social'),
    ('private.notes_page', 'social'),
    ('private.notes_public_enabled', 'social'),
    ('private.notes_room_for', 'social'),
    ('private.people_page', 'social'),
    ('private.reachable', 'social'),
    ('private.reading_page_book_json', 'social'),
    ('private.reading_page_books_entry_gone', 'social'),
    ('private.reading_page_books_entry_moved', 'social'),
    ('private.reading_page_favourites', 'social'),
    ('private.reading_page_finished', 'social'),
    ('private.reading_page_has_regal', 'social'),
    ('private.reading_page_name', 'social'),
    ('private.reading_page_reading', 'social'),
    ('private.reading_page_reads', 'social'),
    ('private.reading_page_review', 'social'),
    ('private.reading_page_shown_books', 'social'),
    ('private.reading_page_token', 'social'),
    ('private.reading_page_year', 'social'),
    ('private.review_folded', 'social'),
    ('private.room_messages_check', 'social'),
    ('private.room_messages_replies_check', 'social'),
    ('private.room_sections_order', 'social'),
    ('private.shelf_book_json', 'social'),
    ('private.social_book_json', 'social'),
    ('private.social_ensure', 'social'),
    ('private.social_of', 'social'),
    ('private.visible', 'social'),
    ('private.visible_notes', 'social'),
    ('public.add_book_chapters', 'social'),
    ('public.answer_request', 'social'),
    ('public.block', 'social'),
    ('public.book_notes', 'social'),
    ('public.book_readers', 'social'),
    ('public.both_read', 'social'),
    ('public.circle_reading', 'social'),
    ('public.circle_want', 'social'),
    ('public.delete_note', 'social'),
    ('public.edit_note', 'social'),
    ('public.feed', 'social'),
    ('public.follow', 'social'),
    ('public.follow_target', 'social'),
    ('public.like', 'social'),
    ('public.mark_notes_read', 'social'),
    ('public.member_finished', 'social'),
    ('public.member_follows', 'social'),
    ('public.member_profile', 'social'),
    ('public.member_reading_log', 'social'),
    ('public.member_reading_record', 'social'),
    ('public.member_want', 'social'),
    ('public.my_blocked', 'social'),
    ('public.my_people', 'social'),
    ('public.my_people_page', 'social'),
    ('public.my_recent_likes', 'social'),
    ('public.my_social', 'social'),
    ('public.note_messages', 'social'),
    ('public.notes_config', 'social'),
    ('public.notes_summary', 'social'),
    ('public.owner_remove_note', 'social'),
    ('public.owner_set_chapter_count', 'social'),
    ('public.owner_set_notes_public', 'social'),
    ('public.post_note', 'social'),
    ('public.post_note_gif', 'social'),
    ('public.post_note_photo', 'social'),
    ('public.post_note_voice', 'social'),
    ('public.profile_links_of', 'social'),
    ('public.public_book_card', 'social'),
    ('public.public_reading_page', 'social'),
    ('public.react_to_note', 'social'),
    ('public.remove_follower', 'social'),
    ('public.renew_reading_page_link', 'social'),
    ('public.report_note', 'social'),
    ('public.session_likers', 'social'),
    ('public.set_book_chapter_count', 'social'),
    ('public.set_book_chapters', 'social'),
    ('public.set_note_chapter', 'social'),
    ('public.set_note_visibility', 'social'),
    ('public.set_private', 'social'),
    ('public.set_reading_page', 'social'),
    ('public.set_reading_page_sections', 'social'),
    ('public.set_social_sections', 'social'),
    ('public.share_book_card', 'social'),
    ('public.unblock', 'social'),
    ('public.unfollow', 'social'),
    ('public.unlike', 'social'),
    ('public.unshare_book_card', 'social'),
    ('public.withdraw_request', 'social'),
    -- buddy
    ('private.buddy_active_count', 'buddy'),
    ('private.buddy_auto', 'buddy'),
    ('private.buddy_card', 'buddy'),
    ('private.buddy_changed', 'buddy'),
    ('private.buddy_co_members', 'buddy'),
    ('private.buddy_counts', 'buddy'),
    ('private.buddy_cursors_gone', 'buddy'),
    ('private.buddy_fraction', 'buddy'),
    ('private.buddy_gate', 'buddy'),
    ('private.buddy_hidden', 'buddy'),
    ('private.buddy_host_gate', 'buddy'),
    ('private.buddy_invite', 'buddy'),
    ('private.buddy_lock_member', 'buddy'),
    ('private.buddy_lock_read', 'buddy'),
    ('private.buddy_me', 'buddy'),
    ('private.buddy_member_gone', 'buddy'),
    ('private.buddy_member_live', 'buddy'),
    ('private.buddy_message_deleted', 'buddy'),
    ('private.buddy_message_for', 'buddy'),
    ('private.buddy_message_json', 'buddy'),
    ('private.buddy_message_new', 'buddy'),
    ('private.buddy_on_entry', 'buddy'),
    ('private.buddy_on_member_link', 'buddy'),
    ('private.buddy_on_member_unlink', 'buddy'),
    ('private.buddy_on_sections_deleted', 'buddy'),
    ('private.buddy_on_sections_inserted', 'buddy'),
    ('private.buddy_on_sections_updated', 'buddy'),
    ('private.buddy_on_session', 'buddy'),
    ('private.buddy_parts', 'buddy'),
    ('private.buddy_rate', 'buddy'),
    ('private.buddy_rate_window', 'buddy'),
    ('private.buddy_reaction_live', 'buddy'),
    ('private.buddy_reactions_json', 'buddy'),
    ('private.buddy_read_live', 'buddy'),
    ('private.buddy_recipients', 'buddy'),
    ('private.buddy_refresh', 'buddy'),
    ('private.buddy_refresh_entry', 'buddy'),
    ('private.buddy_refresh_read', 'buddy'),
    ('private.buddy_sections_live', 'buddy'),
    ('private.buddy_sections_parse', 'buddy'),
    ('private.buddy_send', 'buddy'),
    ('private.buddy_unread', 'buddy'),
    ('private.buddy_voice_attached', 'buddy'),
    ('private.buddy_voice_ext', 'buddy'),
    ('private.buddy_voice_gone', 'buddy'),
    ('private.buddy_voice_parts', 'buddy'),
    ('private.buddy_voice_path', 'buddy'),
    ('private.buddy_voice_readable', 'buddy'),
    ('private.buddy_voice_writable', 'buddy'),
    ('private.buddy_where', 'buddy'),
    ('public.answer_buddy_invite', 'buddy'),
    ('public.archive_buddy_read', 'buddy'),
    ('public.buddy_read', 'buddy'),
    ('public.buddy_read_link', 'buddy'),
    ('public.buddy_read_messages', 'buddy'),
    ('public.buddy_read_target', 'buddy'),
    ('public.create_buddy_read', 'buddy'),
    ('public.delete_buddy_message', 'buddy'),
    ('public.finish_buddy_read', 'buddy'),
    ('public.invite_to_buddy_read', 'buddy'),
    ('public.join_buddy_read', 'buddy'),
    ('public.leave_buddy_read', 'buddy'),
    ('public.link_buddy_entry', 'buddy'),
    ('public.mark_buddy_read', 'buddy'),
    ('public.my_buddy_reads', 'buddy'),
    ('public.post_buddy_message', 'buddy'),
    ('public.react_to_buddy_message', 'buddy'),
    ('public.remove_from_buddy_read', 'buddy'),
    ('public.report_buddy_message', 'buddy'),
    ('public.send_buddy_voice', 'buddy'),
    ('public.set_buddy_hand', 'buddy'),
    ('public.set_buddy_sections', 'buddy'),
    -- library
    ('private.has_work', 'library'),
    ('private.progress_day_write', 'library'),
    ('private.progress_value_in', 'library'),
    ('private.rating_from_review_text', 'library'),
    ('private.rating_only_reviews_fix', 'library'),
    ('private.rating_text_stars', 'library'),
    ('private.reader_highlights_forward_only', 'library'),
    ('private.reader_places_forward_only', 'library'),
    ('public.abandon_reading', 'library'),
    ('public.add_first_session', 'library'),
    ('public.add_manual_book', 'library'),
    ('public.add_to_collection', 'library'),
    ('public.add_to_library', 'library'),
    ('public.change_edition', 'library'),
    ('public.clamp_progress_page', 'library'),
    ('public.clamp_session_progress', 'library'),
    ('public.collection_entries_same_member', 'library'),
    ('public.collection_entries_touch', 'library'),
    ('public.collection_name', 'library'),
    ('public.collections_touch', 'library'),
    ('public.create_collection', 'library'),
    ('public.delete_collection', 'library'),
    ('public.delete_progress_day', 'library'),
    ('public.delete_session', 'library'),
    ('public.entry_status_of', 'library'),
    ('public.finish_reading', 'library'),
    ('public.home_reading_stats', 'library'),
    ('public.latest_session', 'library'),
    ('public.library_entries_derive_status', 'library'),
    ('public.library_genres', 'library'),
    ('public.move_entry_to', 'library'),
    ('public.own_collection', 'library'),
    ('public.progress_page_fits', 'library'),
    ('public.read_again', 'library'),
    ('public.read_as_for_format', 'library'),
    ('public.reading_sessions_no_future_dates', 'library'),
    ('public.reading_sessions_update_status', 'library'),
    ('public.remove_from_collection', 'library'),
    ('public.remove_from_library', 'library'),
    ('public.rename_collection', 'library'),
    ('public.reorder_collection', 'library'),
    ('public.reset_entry_genres', 'library'),
    ('public.reset_entry_series', 'library'),
    ('public.restore_collection_entry', 'library'),
    ('public.save_reader_highlight', 'library'),
    ('public.save_reader_place', 'library'),
    ('public.set_collection_cover', 'library'),
    ('public.set_entry_format', 'library'),
    ('public.set_entry_genres', 'library'),
    ('public.set_entry_hidden', 'library'),
    ('public.set_entry_series', 'library'),
    ('public.set_progress_day', 'library'),
    ('public.set_read_as', 'library'),
    ('public.set_read_total', 'library'),
    ('public.start_reading', 'library'),
    ('public.sync_write', 'library'),
    ('public.update_progress', 'library'),
    ('public.update_session', 'library'),
    ('public.use_own_edition', 'library'),
    -- import
    ('private.import_collection_order_valid', 'import'),
    ('private.import_empty_collections_valid', 'import'),
    ('private.import_job_as_caller', 'import'),
    ('private.import_job_as_member', 'import'),
    ('private.import_job_dequeue', 'import'),
    ('private.import_job_due', 'import'),
    ('private.import_job_ended', 'import'),
    ('private.import_job_enqueue', 'import'),
    ('private.import_job_finish', 'import'),
    ('private.import_job_held', 'import'),
    ('private.import_job_kick', 'import'),
    ('private.import_job_make_empty_collections', 'import'),
    ('private.import_slot_state', 'import'),
    ('private.import_slot_sweep', 'import'),
    ('private.import_slot_ttl', 'import'),
    ('public.cancel_import_job', 'import'),
    ('public.import_book_for', 'import'),
    ('public.import_books', 'import'),
    ('public.import_job_claim', 'import'),
    ('public.import_job_claim_push', 'import'),
    ('public.import_job_fill_covers', 'import'),
    ('public.import_job_place', 'import'),
    ('public.import_job_release', 'import'),
    ('public.import_job_save_cover', 'import'),
    ('public.import_job_save_row', 'import'),
    ('public.import_job_save_write', 'import'),
    ('public.import_job_search_books', 'import'),
    ('public.import_job_take_cover_rows', 'import'),
    ('public.import_job_take_rows', 'import'),
    ('public.import_job_take_write_rows', 'import'),
    ('public.import_job_unclaim_push', 'import'),
    ('public.import_job_write', 'import'),
    ('public.import_place_in_collections', 'import'),
    ('public.import_slot_beat', 'import'),
    ('public.import_slot_leave', 'import'),
    ('public.import_slot_take', 'import'),
    ('public.retry_import_job', 'import'),
    ('public.start_import_job', 'import'),
    -- account
    ('private.can_see_photo', 'account'),
    ('private.is_instance_owner', 'account'),
    ('private.my_profile_links_json', 'account'),
    ('private.profile_link_clean', 'account'),
    ('private.profile_link_ok', 'account'),
    ('private.waitlist_email_ok', 'account'),
    ('public.admit_user', 'account'),
    ('public.can_see_member_file', 'account'),
    ('public.can_see_member_folder', 'account'),
    ('public.can_see_member_photo', 'account'),
    ('public.create_invite_code', 'account'),
    ('public.delete_my_account', 'account'),
    ('public.delete_push_subscription', 'account'),
    ('public.feedback_list', 'account'),
    ('public.feedback_list_with_linear', 'account'),
    ('public.feedback_mark_handled', 'account'),
    ('public.handle_new_user', 'account'),
    ('public.handle_user_confirmed', 'account'),
    ('public.invite_code_status', 'account'),
    ('public.join_waitlist', 'account'),
    ('public.my_profile_links', 'account'),
    ('public.owner_clear_profile_links', 'account'),
    ('public.owner_waitlist', 'account'),
    ('public.owner_waitlist_delete', 'account'),
    ('public.owner_waitlist_prepare_invite', 'account'),
    ('public.owner_waitlist_set_invited', 'account'),
    ('public.renew_follow_link', 'account'),
    ('public.save_push_subscription', 'account'),
    ('public.set_avatar', 'account'),
    ('public.set_profile_links', 'account'),
    ('public.signup_invite', 'account'),
    -- ops
    ('private.buddy_voice_kick', 'ops'),
    ('private.buddy_voice_queue_tick', 'ops'),
    ('private.buddy_voice_sweep_tick', 'ops'),
    ('private.catalogue_check_due', 'ops'),
    ('private.catalogue_check_kick', 'ops'),
    ('private.client_error_hash', 'ops'),
    ('private.cover_gc_due', 'ops'),
    ('private.cover_gc_enabled', 'ops'),
    ('private.cover_gc_entry_added', 'ops'),
    ('private.cover_gc_kick', 'ops'),
    ('private.cover_gc_weekly', 'ops'),
    ('private.cover_store_due', 'ops'),
    ('private.cover_store_kick', 'ops'),
    ('private.cover_store_reconcile', 'ops'),
    ('private.cover_store_rekey', 'ops'),
    ('private.cover_store_tick', 'ops'),
    ('private.enrich_kick', 'ops'),
    ('private.enrich_on_book', 'ops'),
    ('private.feedback_linear_ambiguous', 'ops'),
    ('private.feedback_linear_claim', 'ops'),
    ('private.feedback_linear_done', 'ops'),
    ('private.feedback_linear_enqueue', 'ops'),
    ('private.feedback_linear_fail', 'ops'),
    ('private.feedback_linear_gone', 'ops'),
    ('private.feedback_linear_kick', 'ops'),
    ('private.feedback_linear_retry', 'ops'),
    ('private.feedback_linear_tick', 'ops'),
    ('private.feedback_rate_limit', 'ops'),
    ('private.import_job_tick', 'ops'),
    ('private.import_push_kick', 'ops'),
    ('private.import_push_sweep', 'ops'),
    ('private.purge_activity', 'ops'),
    ('private.purge_client_errors', 'ops'),
    ('private.purge_cron_log', 'ops'),
    ('private.purge_google_books', 'ops'),
    ('private.purge_note_moderation_log', 'ops'),
    ('private.scrub_client_text', 'ops'),
    ('private.shelf_publish_changed', 'ops'),
    ('private.shelf_publish_dispatch', 'ops'),
    ('private.shelf_publish_on_entry', 'ops'),
    ('private.shelf_publish_on_session', 'ops'),
    ('private.shelf_publish_send', 'ops'),
    ('private.shelf_publish_token', 'ops'),
    ('private.voice_sweep_pick', 'ops'),
    ('public.buddy_voice_sweep_batch', 'ops'),
    ('public.buddy_voice_sweep_done', 'ops'),
    ('public.cover_gc_claim', 'ops'),
    ('public.cover_gc_done', 'ops'),
    ('public.cover_gc_failed', 'ops'),
    ('public.cover_gc_mark', 'ops'),
    ('public.cover_store_claim', 'ops'),
    ('public.cover_store_done', 'ops'),
    ('public.cover_store_failed', 'ops'),
    ('public.cover_store_kick', 'ops'),
    ('public.cover_store_release', 'ops'),
    ('public.cover_store_reserve', 'ops'),
    ('public.edge_pace_hold', 'ops'),
    ('public.edge_pace_take', 'ops'),
    ('public.edge_rate_hit', 'ops'),
    ('public.enrich_refresh', 'ops'),
    ('public.enrich_status', 'ops'),
    ('public.feedback_linear_ambiguous', 'ops'),
    ('public.feedback_linear_claim', 'ops'),
    ('public.feedback_linear_done', 'ops'),
    ('public.feedback_linear_fail', 'ops'),
    ('public.feedback_linear_retry', 'ops'),
    ('public.google_books_budget_take', 'ops'),
    ('public.log_client_error', 'ops'),
    ('public.owner_client_error_detail', 'ops'),
    ('public.owner_client_errors', 'ops'),
    ('public.owner_cover_status', 'ops'),
    ('public.purge_abandoned_signups', 'ops'),
    ('public.purge_synced_writes', 'ops'),
    ('public.voice_sweep_batch', 'ops'),
    ('public.voice_sweep_done', 'ops'),
    -- push
    ('private.notification_prefs_json', 'push'),
    ('private.push_buddy_invites', 'push'),
    ('private.push_buddy_replies', 'push'),
    ('private.push_enqueue', 'push'),
    ('private.push_event_url', 'push'),
    ('private.push_events_dispatch', 'push'),
    ('private.push_events_resend', 'push'),
    ('private.push_follows', 'push'),
    ('private.push_goal_reminder_tick', 'push'),
    ('private.push_kick', 'push'),
    ('private.push_kind_enabled', 'push'),
    ('private.push_likes', 'push'),
    ('private.push_note_replies', 'push'),
    ('private.push_quiet_at', 'push'),
    ('private.push_wanted', 'push'),
    ('private.reading_pages_on', 'push'),
    ('public.get_notification_prefs', 'push'),
    ('public.purge_push_events', 'push'),
    ('public.push_event_claim', 'push'),
    ('public.push_event_delivered', 'push'),
    ('public.push_event_delivery', 'push'),
    ('public.push_event_release', 'push'),
    ('public.save_push_timezone', 'push'),
    ('public.set_notification_prefs', 'push'),
    ('private.push_goal_ttl_seconds', 'push'),
    ('public.enable_push_general', 'push')
  ),

  -- ---------------------------------------------------------------- functions
  funcs as (
    select p.oid, p.proacl, p.proowner, p.prosecdef,
           format('%I.%I(%s)', n.nspname, p.proname,
                  regexp_replace(oidvectortypes(p.proargtypes), '\s+', '', 'g')) as sig,
           -- The signature COMMENT ON FUNCTION and the callable list need: identity arguments only,
           -- the ones that tell one overload from its sibling in the same schema.
           format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) as decl,
           n.nspname || '.' || p.proname as fname,
           coalesce(d.domain, 'unfiled') as domain,
           obj_description(p.oid, 'pg_proc') as comment,
           -- Supabase's bootstrap grants EXECUTE on every function to PUBLIC, so the grants as they
           -- are (grants/functions.sql) never say who may call what. These two do.
           has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can,
           has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_can
      from pg_proc p
      join app_ns n on n.oid = p.pronamespace
      left join domains d on d.fname = n.nspname || '.' || p.proname
     where p.prokind in ('f', 'p')
       and p.oid not in (select objid from ext_objs)
  ),
  -- A function that 'domains' does not name lands in functions/unfiled/: a folder that must stay
  -- empty, caught by the snapshot's own diff in CI and by web/tests/schema-domains.test.ts, not
  -- dropped here. The path keeps the long-signature truncation the flat layout had.
  func_files as (
    select 'functions/' || domain || '/' || case when length(sig) > 150 then left(sig, 140) || '-' || left(md5(sig), 8) else sig end || '.sql' as path,
           -- The definition, then the author's own COMMENT ON: the one thing pg_get_functiondef
           -- leaves out, and the sentence that says what the function is for.
           pg_get_functiondef(oid) || E';\n'
             || coalesce('comment on function ' || decl || ' is ' || quote_literal(comment) || E';\n', '') as content
      from funcs
  ),
  -- The real endpoint split: anon / authenticated / SECURITY DEFINER, one line per function.
  callable_lines as (
    select format('%s  anon=%s  authenticated=%s  security_definer=%s', sig,
                  case when anon_can then 'yes' else 'no' end,
                  case when auth_can then 'yes' else 'no' end,
                  case when prosecdef then 'yes' else 'no' end) as line
      from funcs
  ),
  callable_file as (
    select 'grants/callable.sql' as path,
           E'-- Who may really call each function: anon, authenticated, and whether it is SECURITY DEFINER.\n'
           || E'--\n'
           || E'-- Supabase''s bootstrap grants EXECUTE on every function to PUBLIC, so grants/functions.sql\n'
           || E'-- (the grants as they are) cannot answer "what is the API surface": everything is granted\n'
           || E'-- and the revokes of private / of a migration are what take it back. This file is the answer,\n'
           || E'-- one line per function of public and private, sorted. authenticated=no is not callable from\n'
           || E'-- the app at all: it is the cron jobs'' and the Edge Functions'' (service_role).\n'
           || E'--\n'
           || E'-- Generated like the rest of this folder: never edit it, run pnpm schema:snapshot.\n'
           || coalesce(string_agg(line, E'\n' order by line), '-- none') || E'\n' as content
      from callable_lines
  ),

  -- ------------------------------------------------------------------- tables
  col_lines as (
    select a.attrelid as oid,
           string_agg(
             format('  %I %s%s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
                    case a.attidentity when 'a' then ' generated always as identity' when 'd' then ' generated by default as identity' else '' end,
                    case when a.attgenerated = 's' then format(' generated always as (%s) stored', pg_get_expr(d.adbin, d.adrelid))
                         when d.adbin is not null and a.attidentity = '' then ' default ' || pg_get_expr(d.adbin, d.adrelid) else '' end,
                    case when a.attnotnull then ' not null' else '' end),
             -- By name, not by attnum: a column's physical position is not something a migration
             -- can fix (two parallel migrations that both add one land in either order), so
             -- recording it would report drift that no migration could end.
             E',\n' order by a.attname) as body
      from pg_attribute a
      left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where a.attnum > 0 and not a.attisdropped
     group by a.attrelid
  ),
  con_lines as (
    select r.oid,
           string_agg(format('alter table %s add constraint %I %s;', r.qname, k.conname, pg_get_constraintdef(k.oid)), E'\n' order by k.conname) as body
      from app_rels r join pg_constraint k on k.conrelid = r.oid
     where k.contype in ('p', 'u', 'f', 'c', 'x')
     group by r.oid
  ),
  idx_lines as (
    select r.oid,
           string_agg(pg_get_indexdef(i.indexrelid) || ';', E'\n' order by ic.relname) as body
      from app_rels r
      join pg_index i on i.indrelid = r.oid
      join pg_class ic on ic.oid = i.indexrelid
     where not exists (select 1 from pg_constraint k where k.conindid = i.indexrelid and k.contype in ('p', 'u', 'x'))
     group by r.oid
  ),
  -- table / view / column privileges. Only the app's own relations: the grants of `storage`'s
  -- tables (`objects`, `buckets`, `buckets_analytics`, `iceberg_*`, ...) come from the storage
  -- image's own migrations, and its versions disagree — the CLI pin of CI and the developer's
  -- grant `anon` and `authenticated` a different set, cloud is a third — which is drift no
  -- migration could end. The policies on `storage.objects` are ours and stay in.
  rel_priv as (
    select r.oid, r.qname, r.relkind, g.name as grantee, p.privilege_type,
           format('grant %s on %s %s to %s;', lower(p.privilege_type),
                  case when r.relkind in ('v', 'm') then 'table' else 'table' end, r.qname, g.name) as line
      from app_rels r
      cross join lateral aclexplode(coalesce(r.relacl, acldefault('r', r.relowner))) p
      join fmt_grantee g on g.oid = p.grantee
  ),
  -- column-level privileges
  col_priv as (
    select r.oid, r.qname, g.name as grantee,
           format('grant %s (%I) on table %s to %s;', lower(p.privilege_type), a.attname, r.qname, g.name) as line
      from app_rels r
      join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped and a.attacl is not null
      cross join lateral aclexplode(a.attacl) p
      join fmt_grantee g on g.oid = p.grantee
  ),
  all_priv_lines as (
    select oid, qname, line from rel_priv
    union all select oid, qname, line from col_priv
  ),
  priv_agg as (
    select oid, string_agg(line, E'\n' order by line) as body from all_priv_lines group by oid
  ),
  table_files as (
    select 'tables/' || r.qname || '.sql' as path,
           format(E'create table %s (\n%s\n);\n', r.qname, c.body)
           || coalesce(E'\n-- constraints\n' || k.body || E'\n', '')
           || coalesce(E'\n-- indexes\n' || i.body || E'\n', '')
           || E'\n-- row level security\n'
           || case when r.relrowsecurity then format('alter table %s enable row level security;', r.qname)
                   else format('-- row level security is OFF on %s', r.qname) end
           || case when r.relforcerowsecurity then format(E'\nalter table %s force row level security;', r.qname) else '' end
           || coalesce(E'\n\n-- grants (anon, authenticated, service_role, public)\n' || pa.body, E'\n\n-- no grants to anon, authenticated, service_role, public')
           || E'\n' as content
      from app_rels r
      join col_lines c on c.oid = r.oid
      left join con_lines k on k.oid = r.oid
      left join idx_lines i on i.oid = r.oid
      left join priv_agg pa on pa.oid = r.oid
     where r.relkind in ('r', 'p')
  ),

  -- -------------------------------------------------------------------- views
  view_files as (
    select 'views/' || r.qname || '.sql' as path,
           format(E'create %s %s%s as\n%s\n',
                  case r.relkind when 'm' then 'materialized view' else 'view' end, r.qname,
                  case when r.reloptions is not null
                       then ' with (' || (select string_agg(o, ', ' order by o) from unnest(r.reloptions) o) || ')' else '' end,
                  rtrim(pg_get_viewdef(r.oid, true), ';') || ';')
           || coalesce(E'\n-- indexes\n' || i.body || E'\n', '')
           || coalesce(E'\n-- grants (anon, authenticated, service_role, public)\n' || pa.body || E'\n', '') as content
      from app_rels r
      left join idx_lines i on i.oid = r.oid
      left join priv_agg pa on pa.oid = r.oid
     where r.relkind in ('v', 'm')
  ),

  -- ---------------------------------------------------------------- triggers
  trig as (
    select format('%I.%I', n.nspname, c.relname) as qname, t.tgname, t.tgenabled,
           pg_get_triggerdef(t.oid, true) as def
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join trigger_ns n on n.oid = c.relnamespace
      join pg_proc p on p.oid = t.tgfoid
     where not t.tgisinternal
       and p.pronamespace in (select oid from app_ns)
  ),
  trigger_files as (
    select 'triggers/' || qname || '.sql' as path,
           string_agg(def || ';' || case when tgenabled = 'D' then format(E'\nalter table %s disable trigger %I;', qname, tgname) else '' end,
                      E'\n\n' order by tgname) || E'\n' as content
      from trig group by qname
  ),

  -- ---------------------------------------------------------------- policies
  pol as (
    select r.qname, pc.polname,
           format('create policy %I on %s as %s for %s to %s%s%s;',
                  pc.polname, r.qname,
                  case when pc.polpermissive then 'permissive' else 'restrictive' end,
                  case pc.polcmd when 'r' then 'select' when 'a' then 'insert' when 'w' then 'update' when 'd' then 'delete' else 'all' end,
                  case when pc.polroles = '{0}' then 'public'
                       else (select string_agg(ro.rolname, ', ' order by ro.rolname) from pg_roles ro where ro.oid = any (pc.polroles)) end,
                  case when pc.polqual is not null then E'\n  using (' || pg_get_expr(pc.polqual, pc.polrelid) || ')' else '' end,
                  case when pc.polwithcheck is not null then E'\n  with check (' || pg_get_expr(pc.polwithcheck, pc.polrelid) || ')' else '' end) as def
      from pg_policy pc join rels r on r.oid = pc.polrelid
  ),
  policy_files as (
    select 'policies/' || qname || '.sql' as path,
           string_agg(def, E'\n\n' order by polname) || E'\n' as content
      from pol group by qname
  ),

  -- ------------------------------------------------------------------- grants
  schema_grants as (
    select format('grant %s on schema %I to %s;', lower(p.privilege_type), n.nspname, g.name) as line
      from pg_namespace n
      cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) p
      join fmt_grantee g on g.oid = p.grantee
     where n.nspname in (select schema_name from own_schemas)
  ),
  func_grants as (
    select format('grant execute on function %s to %s;', f.sig, g.name) as line
      from funcs f
      cross join lateral aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) p
      join fmt_grantee g on g.oid = p.grantee
  ),
  seq_grants as (
    select format('grant %s on sequence %s to %s;', lower(p.privilege_type), format('%I.%I', n.nspname, c.relname), g.name) as line
      from pg_class c
      join app_ns n on n.oid = c.relnamespace
      cross join lateral aclexplode(coalesce(c.relacl, acldefault('S', c.relowner))) p
      join fmt_grantee g on g.oid = p.grantee
     where c.relkind = 'S'
  ),
  default_grants as (
    select format('alter default privileges for role %s in schema %s grant %s on %s to %s;',
                  pg_get_userbyid(d.defaclrole), coalesce(n.nspname, '(all schemas)'), lower(p.privilege_type),
                  case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions' when 'n' then 'schemas' when 'T' then 'types' end,
                  g.name) as line
      from pg_default_acl d
      left join pg_namespace n on n.oid = d.defaclnamespace
      cross join lateral aclexplode(d.defaclacl) p
      join fmt_grantee g on g.oid = p.grantee
     where coalesce(n.nspname, 'public') in (select schema_name from app_schemas)
  ),
  grant_files as (
    select 'grants/schemas.sql' as path, coalesce(string_agg(line, E'\n' order by line), '-- none') || E'\n' as content from schema_grants
    union all select 'grants/tables.sql', coalesce(string_agg(line, E'\n' order by line), '-- none') || E'\n'
      from (select distinct line from all_priv_lines) x
    union all select 'grants/functions.sql', coalesce(string_agg(line, E'\n' order by line), '-- none') || E'\n' from func_grants
    union all select 'grants/sequences.sql', coalesce(string_agg(line, E'\n' order by line), '-- none') || E'\n' from seq_grants
    union all select 'grants/default-privileges.sql', coalesce(string_agg(line, E'\n' order by line), '-- none') || E'\n' from default_grants
  ),

  -- ---------------------------------------------------------- types, extensions
  type_files as (
    select 'types/' || format('%I.%I', n.nspname, t.typname) || '.sql' as path,
           format(E'create type %I.%I as enum (\n%s\n);\n', n.nspname, t.typname,
                  (select string_agg(format('  %L', e.enumlabel), E',\n' order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid)) as content
      from pg_type t join app_ns n on n.oid = t.typnamespace
     where t.typtype = 'e' and t.oid not in (select objid from ext_objs)
  ),
  extension_files as (
    select 'extensions.sql' as path,
           coalesce(string_agg(format('create extension if not exists %I with schema %I;', e.extname, n.nspname), E'\n' order by e.extname), '-- none') || E'\n' as content
      from pg_extension e join pg_namespace n on n.oid = e.extnamespace
     where e.extname <> 'plpgsql'
  ),

  -- ---------------------------------------------------------------- cron, realtime
  cron_files as (
    select 'cron/jobs.sql' as path,
           coalesce(string_agg(
             format(E'-- %s%s\nselect cron.schedule(%L, %L, $job$%s$job$);',
                    coalesce(j.jobname, '(unnamed)'), case when j.active then '' else ' (INACTIVE)' end,
                    j.jobname, j.schedule, j.command),
             E'\n\n' order by j.jobname, j.command), '-- no jobs') || E'\n' as content
      from cron.job j
  ),
  publication_files as (
    select 'realtime/publication.sql' as path,
           coalesce(string_agg(body, E'\n\n' order by pubname), '-- no publications') || E'\n' as content
      from (
        select p.pubname,
               format(E'-- publication %I (insert=%s update=%s delete=%s truncate=%s all tables=%s)\n%s',
                      p.pubname, p.pubinsert, p.pubupdate, p.pubdelete, p.pubtruncate, p.puballtables,
                      coalesce((select string_agg(format('alter publication %I add table %I.%I%s%s;', pt.pubname, pt.schemaname, pt.tablename,
                                                          case when pt.attnames is not null and cardinality(pt.attnames) > 0
                                                                    and cardinality(pt.attnames) < (select count(*) from pg_attribute a where a.attrelid = format('%I.%I', pt.schemaname, pt.tablename)::regclass and a.attnum > 0 and not a.attisdropped)
                                                               then ' (' || array_to_string(pt.attnames, ', ') || ')' else '' end,
                                                          case when pt.rowfilter is not null then ' where (' || pt.rowfilter || ')' else '' end),
                                                 E'\n' order by pt.schemaname, pt.tablename)
                                  from pg_publication_tables pt where pt.pubname = p.pubname), '-- no tables')) as body
          from pg_publication p
         -- Only the app's own publication. `supabase_realtime_messages_publication` and the
         -- `realtime.messages_YYYY_MM_DD` tables it carries are the realtime platform's (a new
         -- partition every day), and Postgres' own `pg_*` publications are never the app's.
         where p.pubname = 'supabase_realtime'
      ) pubs
  ),

  files as (
    select path, content from func_files
    union all select path, content from table_files
    union all select path, content from view_files
    union all select path, content from trigger_files
    union all select path, content from policy_files
    union all select path, content from grant_files
    union all select path, content from callable_file
    union all select path, content from type_files
    union all select path, content from extension_files
    union all select path, content from cron_files
    union all select path, content from publication_files
  )
select jsonb_agg(jsonb_build_object('path', path, 'content', content) order by path)::text as snapshot from files;
