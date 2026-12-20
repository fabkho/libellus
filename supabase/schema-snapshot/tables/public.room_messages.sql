create table public.room_messages (
  author_id uuid not null,
  body text not null,
  client_id uuid not null,
  created_at timestamp with time zone default clock_timestamp() not null,
  deleted_at timestamp with time zone,
  deleted_by uuid,
  edited_at timestamp with time zone,
  gif_height integer,
  gif_url text,
  gif_width integer,
  id uuid default gen_random_uuid() not null,
  kind text default 'text'::text not null,
  moderated boolean default false not null,
  photo_height integer,
  photo_mime text,
  photo_object text,
  photo_width integer,
  reply_to uuid,
  room_id uuid not null,
  section_id uuid,
  spoiler boolean default false not null,
  visibility text not null,
  voice_duration_ms integer,
  voice_mime text,
  voice_object text,
  voice_peaks smallint[]
);

-- constraints
alter table public.room_messages add constraint room_messages_author_id_client_id_key UNIQUE (author_id, client_id);
alter table public.room_messages add constraint room_messages_author_id_fkey FOREIGN KEY (author_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.room_messages add constraint room_messages_deleted_by CHECK (((deleted_by IS NULL) OR (deleted_at IS NOT NULL)));
alter table public.room_messages add constraint room_messages_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.room_messages add constraint room_messages_kind CHECK ((kind = ANY (ARRAY['text'::text, 'voice'::text, 'photo'::text, 'gif'::text])));
alter table public.room_messages add constraint room_messages_moderated CHECK (((NOT moderated) OR (deleted_at IS NOT NULL)));
alter table public.room_messages add constraint room_messages_pkey PRIMARY KEY (id);
alter table public.room_messages add constraint room_messages_reply_to_fkey FOREIGN KEY (reply_to) REFERENCES room_messages(id) ON DELETE SET NULL;
alter table public.room_messages add constraint room_messages_room_id_fkey FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE;
alter table public.room_messages add constraint room_messages_section_id_fkey FOREIGN KEY (section_id) REFERENCES room_sections(id) ON DELETE CASCADE;
alter table public.room_messages add constraint room_messages_shape CHECK (COALESCE(
CASE
    WHEN (deleted_at IS NOT NULL) THEN ((body = ''::text) AND (voice_object IS NULL) AND (voice_mime IS NULL) AND (voice_duration_ms IS NULL) AND (voice_peaks IS NULL) AND (photo_object IS NULL) AND (photo_mime IS NULL) AND (photo_width IS NULL) AND (photo_height IS NULL) AND (gif_url IS NULL) AND (gif_width IS NULL) AND (gif_height IS NULL))
    WHEN (kind = 'text'::text) THEN ((char_length(body) >= 1) AND (char_length(body) <= 2000) AND (body ~ '[^[:space:][:cntrl:]\u00a0\u200b]'::text) AND (voice_object IS NULL) AND (voice_mime IS NULL) AND (voice_duration_ms IS NULL) AND (voice_peaks IS NULL) AND (photo_object IS NULL) AND (photo_mime IS NULL) AND (photo_width IS NULL) AND (photo_height IS NULL) AND (gif_url IS NULL) AND (gif_width IS NULL) AND (gif_height IS NULL))
    WHEN (kind = 'voice'::text) THEN ((body = ''::text) AND (voice_mime = ANY (ARRAY['audio/mp4'::text, 'audio/webm'::text, 'audio/ogg'::text])) AND (voice_object = (((((((author_id)::text || '/'::text) || (room_id)::text) || '/'::text) || (client_id)::text) || '.'::text) ||
    CASE voice_mime
        WHEN 'audio/mp4'::text THEN 'm4a'::text
        WHEN 'audio/webm'::text THEN 'webm'::text
        ELSE 'ogg'::text
    END)) AND ((voice_duration_ms >= 1) AND (voice_duration_ms <= 120000)) AND ((voice_peaks IS NULL) OR (((cardinality(voice_peaks) >= 1) AND (cardinality(voice_peaks) <= 48)) AND (0 <= ALL (voice_peaks)) AND (100 >= ALL (voice_peaks)))) AND (photo_object IS NULL) AND (photo_mime IS NULL) AND (photo_width IS NULL) AND (photo_height IS NULL) AND (gif_url IS NULL) AND (gif_width IS NULL) AND (gif_height IS NULL))
    WHEN (kind = 'photo'::text) THEN ((body = ''::text) AND (photo_mime = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text])) AND (photo_object = (((((((author_id)::text || '/'::text) || (room_id)::text) || '/'::text) || (client_id)::text) || '.'::text) ||
    CASE photo_mime
        WHEN 'image/jpeg'::text THEN 'jpg'::text
        WHEN 'image/png'::text THEN 'png'::text
        ELSE 'webp'::text
    END)) AND ((photo_width >= 1) AND (photo_width <= 12000)) AND ((photo_height >= 1) AND (photo_height <= 12000)) AND (voice_object IS NULL) AND (voice_mime IS NULL) AND (voice_duration_ms IS NULL) AND (voice_peaks IS NULL) AND (gif_url IS NULL) AND (gif_width IS NULL) AND (gif_height IS NULL))
    WHEN (kind = 'gif'::text) THEN ((body = ''::text) AND (char_length(gif_url) <= 500) AND (gif_url ~ '^https://static[0-9]*\.klipy\.com/[A-Za-z0-9._~%/+=?&-]+$'::text) AND ((gif_width >= 1) AND (gif_width <= 99999)) AND ((gif_height >= 1) AND (gif_height <= 99999)) AND (voice_object IS NULL) AND (voice_mime IS NULL) AND (voice_duration_ms IS NULL) AND (voice_peaks IS NULL) AND (photo_object IS NULL) AND (photo_mime IS NULL) AND (photo_width IS NULL) AND (photo_height IS NULL))
    ELSE false
END, false));
alter table public.room_messages add constraint room_messages_visibility_check CHECK ((visibility = ANY (ARRAY['private'::text, 'friends'::text, 'public'::text, 'members'::text])));
alter table public.room_messages add constraint room_messages_voice_level CHECK (((kind <> 'voice'::text) OR (visibility = ANY (ARRAY['private'::text, 'friends'::text]))));

-- indexes
CREATE INDEX room_messages_author ON public.room_messages USING btree (author_id, created_at DESC);
CREATE INDEX room_messages_deleted_by ON public.room_messages USING btree (deleted_by) WHERE (deleted_by IS NOT NULL);
CREATE INDEX room_messages_public_author ON public.room_messages USING btree (author_id) WHERE ((visibility = 'public'::text) AND (deleted_at IS NULL));
CREATE INDEX room_messages_reply_to ON public.room_messages USING btree (reply_to) WHERE (reply_to IS NOT NULL);
CREATE INDEX room_messages_room ON public.room_messages USING btree (room_id, section_id, created_at DESC);
CREATE INDEX room_messages_section ON public.room_messages USING btree (section_id, created_at DESC);

-- row level security
alter table public.room_messages enable row level security;

-- grants (anon, authenticated, service_role, public)
grant delete on table public.room_messages to service_role;
grant insert on table public.room_messages to service_role;
grant maintain on table public.room_messages to service_role;
grant references on table public.room_messages to service_role;
grant select on table public.room_messages to service_role;
grant trigger on table public.room_messages to service_role;
grant truncate on table public.room_messages to service_role;
grant update on table public.room_messages to service_role;
