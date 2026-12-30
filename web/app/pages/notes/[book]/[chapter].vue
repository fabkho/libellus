<script setup lang="ts">
// A chapter of a Book's Notes (docs/plans/book-notes.md parts 2.3, 2.5, 5; docs/parity.md, *Notes, a chapter*, *Notes, visibility*): the buddy read's thread screen, built from the same
// base components (`UiChatThread`, `UiBubble`, `UiComposer`, one reaction bar a bubble), filled with the notes of one chapter that she may see (stores/notes.ts): optimistic sends that wait
// in the queue, day separators, runs by author, earlier pages on scrolling up, a quote and a swipe to answer. What a note adds to a buddy read's message is its **audience**:
// - **marks**: a globe and "Everyone" in the bubble's sender line of a public note (others' and hers), a lock and "Only me" under her private one, nothing for Friends. While the owner's switch for
//   Everyone is off a public note counts as a friends' note: no globe, and her own says "Everyone · paused" in its action bar.
// - **the split send button** (`UiComposer` `sendOptions`, @fabkho/ui 0.13): the tab beside send opens the menu Only me · Friends · Everyone (two items without the switch; a reply's wider levels are off, with the reason), the
//   tab itself shows the chosen audience only as its icon (+ a chevron), the button its glyph and tone, and the words live in the menu and in the accessible names, all before anything is sent, so nothing about it can fold away with the keyboard. A new note starts at the level the device
//   remembers (Only me or Friends); Everyone is for one note, the button returns to the remembered level after it is sent, and the one quiet line "Visible to all members of BetterReads, with your
//   name and photo. Just this note." stands over the capsule while it is on Everyone. A reply starts at the narrower of its parent's level and the remembered one and cannot be wider than the note it answers.
// - **the action bar**: the six reactions, Reply, Copy; on her note **Who can see this** and **Delete**; on another's **Report** (the sheet of the buddy read, to the owner) and **Block {name}**.
// - **quotes**: the server's word: the author and first words, "A note you can't see" for a note she may not read, "Note removed" for a tombstone, "Voice message", "Photo", "GIF" or "Spoiler" for those notes.
// - **the rail** (docs/plans/composer-rail.md): the always-present row above the capsule with page-reference chips, Photo, GIF and Spoiler (`components/notes/NotesComposerRail.vue`); the field itself untouched. The new-note composer only; the edit bar has none.
// - **voice notes** (docs/parity.md, *Notes, a chapter*): the microphone is offered **only at Only me or Friends** (`voiceMaxMs`, gated by the audience: at Everyone it is gone, and the audience row is not
//   there while the microphone is live, so it cannot be changed under a recording; a recording that reaches `sendVoice` at another audience is never posted, it is dropped with a word). A recording is a
//   note of its own at that audience, stored in the private bucket first and posted after (the same line, the same offline behaviour as a buddy read's voice message, stores/notes.ts); it is drawn by the
//   base's `UiVoiceBubble` with the note's level like her text notes. **Nothing is signed or fetched when the thread loads**: the play button's press is taken here first (`voicePress`, capture
//   phase) and asks the store for a URL of five minutes the first time; one voice at a time (the base's player); leaving the thread silences it. Only the note's viewers see a voice note and hear it.
// **The veil** (the app's, as in a buddy read): a chapter that is not open to her (her chapter has not reached it and she has not opened it anyway) is not read at all: this page shows the quiet
// "hidden" screen with "Show anyway", and only her yes (a peek, kept on this device; her chapter does not move) asks the database for it. A text, photo or GIF note can carry a Spoiler veil, revealed on the device.
// Read when it opens, when the app comes back to the front and on Refresh: no Realtime (tests/notes-entry.test.ts).
import type { BarAction } from '#layers/ui/app/components/ui/ReactionBar.vue'
import { durationToken, easingToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'
import { revealThread } from '~/utils/threadReveal'
import { isRetryableNoteError, NOTE_EMOJI, type NoteQuote } from '~/data/notes'
import { isBookId, isChapterSegment, notesPath } from '~/utils/notesRoute'
import { chapterOfSegment, noteErrorKey, type NoteItem } from '~/utils/notes'
import { pageRefSegments, type Segment } from '~/utils/pageRefs'
import { sameAuthorRun } from '~/utils/roomThread'
import { VOICE_MAX_MS, type PreparedVoice } from '~/data/buddyVoice'
import { PHOTO_ACCEPT } from '~/data/photo'
import type { GifItem, GifSearch } from '#layers/ui/app/utils/chat/gif'
import { clampToOffer, noteSendOptions, noteVoiceAllowed, settleLevel, startLevel, type NoteLevel } from '~/utils/noteVisibility'
import { useThreadScreen } from '~/composables/useThreadScreen'
import { notesThreadAdapter } from '~/utils/notesThreadAdapter'
import { useBookStore } from '~/stores/book'
import { useNotesStore } from '~/stores/notes'
import { useSessionStore } from '~/stores/session'
import { useSocialStore } from '~/stores/social'

definePageMeta({
  layout: 'tabs',
  screen: 'notes',
  pushed: true,
  // The tab bar steps away while the chat fills the screen (components/shell/TabBar.vue).
  immersive: true,
  // One page per thread: going from one chapter to another starts its own state (what she tapped, what she was writing).
  key: (route) => route.fullPath,
  validate: (route) => isBookId(route.params.book) && isChapterSegment(route.params.chapter),
})

const { t, locale } = useI18n()
const route = useRoute()
const store = useNotesStore()
const books = useBookStore()
const session = useSessionStore()
const social = useSocialStore()
const online = useOnline()

const bookId = computed(() => String(route.params.book))
const me = computed(() => session.member?.id ?? null)
const book = computed(() => books.page(bookId.value)?.book ?? null)
const room = computed(() => store.roomOf(bookId.value))
const chapter = computed(() => chapterOfSegment(room.value, route.params.chapter))
/** The veil's answer for this thread; null while the page is not loaded or the chapter is not part of it. */
const view = computed(() => (room.value && chapter.value ? store.view(room.value.id, chapter.value.id) : null))
const publicEnabled = computed(() => store.publicEnabled)

// ------------------------------------------------------------------ the shell

const missing = computed(() => (!room.value && (error.value === 'not_found' || error.value === 'notes_unavailable')) || (!!room.value && !chapter.value))

const quoteWords = computed(() => ({
  deleted: t('uiText.chat.reply.deleted'),
  someone: t('member.someone'),
  you: t('uiText.chat.reply.you'),
  hidden: t('notes.thread.hiddenQuote'),
  voice: t('notes.thread.voiceQuote'),
  spoiler: t('notes.thread.spoilerQuote'),
  photo: t('notes.thread.photoQuote'),
  gif: t('notes.thread.gifQuote'),
}))
const voicePlayer = useVoicePlayer()

/** A note and its own audience: what the server's quote of an answer needs (the chat layer never looks a note up later). */
function quoteOfNote(item: NoteItem | null): NoteQuote | null {
  if (!item || !item.id) return null
  return {
    kind: 'note',
    id: item.id,
    author: { id: item.authorId ?? '', name: item.author, photo: null },
    excerpt: item.voice ? '' : item.body.replace(/\s+/g, ' ').trim().slice(0, 140),
    voice: item.voice,
    spoiler: item.spoiler === true,
    media: item.media ? (item.media.kind === 'gif' ? 'gif' : item.media.kind === 'image' ? 'photo' : null) : null,
  }
}

/**
 * The half of this screen a buddy read's thread has too (`composables/useThreadScreen.ts`): the messages, the send queue's three
 * answers, the quotes, the action bar, the delete confirm, the veil's one way in, the load and the press on a voice note. The adapter
 * closes over this chapter (`notesThreadAdapter`); what is here is what only Notes has — the audience and its flow, the microphone's
 * gate, the edit flow, the Refresh and the visibility it is asked on.
 */
const screen = useThreadScreen(
  notesThreadAdapter({
    store,
    bookId: () => bookId.value,
    roomId: () => room.value?.id ?? '',
    chapterId: () => chapter.value?.id ?? '',
    hasRoom: () => !!room.value && !!chapter.value,
    me: () => me.value,
    isOpen: () => view.value?.open === true,
    missing: () => missing.value,
    veiled: () => view.value?.veiled === true,
    errorWord: (code) => t(noteErrorKey(code as NoteErrorCode)),
    retryable: (code) => isRetryableNoteError(code as NoteErrorCode),
    level: () => level.value,
    voiceAllowed: () => noteVoiceAllowed(sendAs.value as NoteLevel, parentForVoice.value),
    spoiler: () => spoiler.value,
    spoilerSent: () => (spoiler.value = false),
    backTo: () => notesPath(bookId.value),
  }),
  {
    emojis: NOTE_EMOJI,
    likeEmoji: NOTE_EMOJI[0] ?? '',
    canLike: () => true,
    canWrite: () => true,
    quoteWords: () => quoteWords.value,
    barWords: () => ({ report: t('notes.thread.report'), delete: t('notes.thread.delete') }),
    extraActions: (item) => extraActions(item),
    onAction: (id, item) => takesAction(id, item),
    sendQuote: quoteOfNote,
    deleteText: () => t('notes.thread.deleteText'),
    offlineWord: () => t(noteErrorKey('offline')),
    failedWord: () => t('notes.thread.voicePlayFailed'),
    composerTestid: 'notesThread',
    voicePlayer,
  },
)

const { items, text, replyTo, notice, fresh, hasMore, olderStatus, loadOlder, quoteFor, replyChip, retry, discard, react, answer, actionsOf, action, deleteOpen, deleteBusy, deleteError, deleteText, confirmDelete, reportId, reportOpen, onPress: voicePress, status, error, showOpen, showAnyway, back, refresh } = screen

const byKey = computed(() => new Map(items.value.map((i) => [i.key, i])))
const noteOf = (item: { key: string }): NoteItem => {
  const found = byKey.value.get(item.key)
  if (!found) throw new Error(`no note ${item.key}`)
  return found
}

/** The Spoiler chip's per-draft flag (the rail's toggle): sent with the next note and off again after; the page is one per thread, so a thread change resets it too. */
const spoiler = ref(false)

/** The spoiler notes this device has shown (docs/plans/composer-rail.md): one revealed set per thread, this page's own — a veil is answered here and nowhere else. */
const revealed = ref(new Set<string>())
/** A spoiler note is veiled until she shows it (`UiBubble` `veiled`): out of sight and out of the accessibility tree, the bubble keeps its size. */
const veiledOf = (item: NoteItem): boolean => item.spoiler === true && item.kind !== 'system' && !revealed.value.has(item.key)
function revealOf(key: string) {
  revealed.value = new Set(revealed.value).add(key)
}

// ------------------------------------------------------------------ photos and GIFs (the rail's chips)

/** The hidden file input the Photo chip opens. The shared accept list includes GIF; the Notes wrapper refuses it (GIFs come from KLIPY). */
const photoInput = ref<HTMLInputElement | null>(null)
function pickPhoto() {
  photoInput.value?.click()
}

/** A picked file: the store prepares it before any bubble or queue job exists, then sends only the prepared JPEG. */
async function photoPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] ?? null
  input.value = ''
  if (!file) return
  const roomId = room.value?.id
  const chapterId = chapter.value?.id
  if (!roomId || !chapterId) return
  const sent = await store.sendPhoto(roomId, chapterId, file, level.value, {
    replyTo: replyTo.value?.id ?? null,
    quote: quoteOfNote(replyTo.value),
    spoiler: spoiler.value,
  })
  if (!sent.ok) notice.value = t(noteErrorKey(sent.error))
  else afterSend()
}
/** The GIF chip opens the picker (KLIPY through the `klipy-gif` function); a failure is one sentence of ours, never a crash. */
const gifOpen = ref(false)
const gifSearch: GifSearch = async (q, page, feed) => {
  const result = await store.searchGifs(q, page, feed, locale.value)
  return result.error !== null ? { data: null, error: t(noteErrorKey(result.error)) } : { data: result.data, error: null }
}
const composerDock = useTemplateRef<HTMLElement>('composerDock')
const gifFeeds = computed(() => ({ trending: t('notes.gif.trending'), booktok: t('notes.gif.booktok') }))

/** A picked GIF: one optimistic bubble at the audience and spoiler of the draft (`store.sendGif`). */
async function pickGif(gif: GifItem) {
  if (!gifOpen.value) return
  gifOpen.value = false
  const roomId = room.value?.id
  const chapterId = chapter.value?.id
  if (!roomId || !chapterId) return
  const sent = await store.sendGif(roomId, chapterId, { url: gif.url, width: gif.sentWidth, height: gif.sentHeight }, level.value, {
    replyTo: replyTo.value?.id ?? null,
    quote: quoteOfNote(replyTo.value),
    spoiler: spoiler.value,
  })
  if (!sent.ok) notice.value = t(noteErrorKey(sent.error))
  else afterSend()
}

// ------------------------------------------------------------------ the media viewer (photos signed on demand)

/** The picture on screen full screen (`UiMediaViewer`); null while nothing is open. */
const viewer = ref<{ url: string; label: string } | null>(null)

/**
 * A tap on a photo or a GIF opens it full screen: a photo only once its URL is signed (and never while its spoiler is veiled), a GIF
 * from its provider's URL at once. A text note's tap does nothing here.
 */
async function openMedia(item: NoteItem) {
  const media = item.media
  if (!media || veiledOf(item)) return
  if (media.kind === 'gif' && media.url) {
    viewer.value = { url: media.url, label: t('notes.thread.gifQuote') }
    return
  }
  if (media.kind === 'image' && media.path && room.value && chapter.value) {
    const signed = await store.signPhoto(room.value.id, chapter.value.id, media.path)
    if (signed.data) viewer.value = { url: signed.data, label: t('notes.thread.photoQuote') }
    else notice.value = t(noteErrorKey(signed.error))
  }
}

/** A signed URL stopped working (`UiBubble` `mediaFailed`): forgotten and signed again, five fresh minutes. */
function mediaFailed(path: string) {
  if (room.value && chapter.value) void store.mediaFailed(room.value.id, chapter.value.id, path)
}

// A photo is signed when it is drawn (a spoiler's only after it is shown) — never at a load of the thread: the store keeps the URL five
// minutes, and the bubble keeps the picture's shape while it loads.
watchEffect(() => {
  for (const item of items.value) {
    const media = item.media
    if (item.kind === 'media' && media?.kind === 'image' && media.path && !media.url && !media.unavailable && !veiledOf(item) && room.value && chapter.value) void store.signPhoto(room.value.id, chapter.value.id, media.path)
  }
})

/**
 * A note's body as the thread draws it, its own text with each page or line reference a chip (utils/pageRefs.ts,
 * components/notes/PageRef.vue). Null when the base draws the body as it is: a voice note has no words, a removed note is a system
 * line and never reaches a bubble, and a text without a reference is the plain string it was. Cut once per note per read, by key, for
 * the body slot's condition and for the words it draws.
 */
const chipsOf = computed(() => new Map(items.value.map((note) => [note.key, bodyChips(note)])))

function bodyChips(item: { kind: string; body: string }): Segment[] | null {
  if (item.kind !== 'text' || !item.body) return null
  const segments = pageRefSegments(item.body)
  return segments.some((segment) => segment.kind === 'ref') ? segments : null
}

// ------------------------------------------------------------------ title

const isEnd = computed(() => chapter.value?.kind === 'end')
const title = computed(() => (!chapter.value ? '' : isEnd.value ? t('notes.wholeBook') : t('notes.chapter', { n: chapter.value.position })))
useHead({ title: () => `${title.value || t('notes.title')} · ${t('app.name')}` })

// ------------------------------------------------------------------ the audience, which no buddy read has

const chat = useTemplateRef<{ scroller: HTMLElement | null; jumpTo: (id: string) => Promise<void>; toNewest: () => void }>('chat')

/** The audience of the note she is writing. */
const level = ref<NoteLevel>(clampToOffer(store.remembered, store.publicEnabled))
/** What a reply may not be wider than: the note it answers, as it shows to her. */
const parentLevel = computed<NoteLevel | null>(() => (replyTo.value ? replyTo.value.effectiveVisibility : null))
/** The menu of the split send button: what each audience means, and why a wider one is off while she answers a narrower note. */
const sendOptions = computed(() =>
  noteSendOptions(publicEnabled.value, parentLevel.value, {
    levels: {
      private: { label: t('notes.level.private'), hint: t('notes.level.privateHint') },
      friends: { label: t('notes.level.friends'), hint: t('notes.level.friendsHint') },
      public: { label: t('notes.level.public'), hint: t('notes.level.publicHint') },
    },
    heldBack: t('notes.level.heldBack'),
  }),
)
/** `v-model:send-as` of the composer: the audience of the note she is writing (a value the menu does not know is not taken). */
const sendAs = computed<string>({
  get: () => level.value,
  set: (next) => chooseLevel(next as NoteLevel),
})

function startAgain() {
  level.value = settleLevel(startLevel(store.remembered, parentLevel.value), store.publicEnabled, parentLevel.value)
}
watch(replyTo, startAgain)
// The owner's switch changed while she was writing: Everyone is gone from the control, and from her choice.
watch(publicEnabled, () => (level.value = settleLevel(level.value, store.publicEnabled, parentLevel.value)))
function chooseLevel(next: NoteLevel) {
  level.value = settleLevel(next, store.publicEnabled, parentLevel.value)
  // The device remembers a choice for the next note, except Everyone: that is one note's.
  store.remember(level.value)
}

/** The note she answers, as the microphone's gate reads it (`noteVoiceAllowed`): hers and live — a private one of whatever kind, or a Friends voice one — never wider, or nothing. */
const parentForVoice = computed(() => (replyTo.value ? { mine: replyTo.value.mine, visibility: replyTo.value.visibility as NoteLevel, removed: replyTo.value.removed, voice: Boolean(replyTo.value.voice) } : null))

/**
 * The microphone: only while the split send button is on **Only me** or **Friends** (Everyone is a text note's audience), and only when the note is new or answers the one note the
 * database takes a voice answer to (`noteVoiceAllowed`, tested in Node). At Everyone the field is not offered a recording, so the capsule shows Send; an option that is neither takes the
 * microphone away.
 */
const voiceMaxMs = computed(() => (noteVoiceAllowed(sendAs.value as NoteLevel, parentForVoice.value) ? VOICE_MAX_MS : undefined))

/** After any send (text, photo, GIF): the audience back on what the device remembers, the spoiler and reply off. */
function afterSend() {
  level.value = clampToOffer(store.remembered, store.publicEnabled)
  spoiler.value = false
  replyTo.value = null
}

/** The thread's own send, and then the two things only Notes does: the control back on what the device remembers, the thread at its newest. */
async function send() {
  const wrote = text.value
  await screen.send()
  if (!wrote.trim() || text.value) return
  afterSend()
  chat.value?.toNewest()
}
/** A finished recording: the screen's send, and the thread scrolled to its newest when it went. */
async function sendVoice(voice: PreparedVoice) {
  const before = notice.value
  await screen.sendVoice(voice)
  if (before === notice.value) chat.value?.toNewest()
}

// ------------------------------------------------------------------ the action bar

/** What only a note's bar offers: Edit and its audience on hers, Block on somebody else's. */
function extraActions(item: NoteItem): BarAction[] {
  if (!item.mine) return [{ id: 'block', label: t('notes.thread.block', { name: item.author?.trim() || t('member.someone') }), icon: 'ban' }]
  const list: BarAction[] = []
  // Her own live text note: its words can be corrected. A voice note is a recording and a tombstone stays one, so neither is offered it.
  if (!item.voice && !item.media && !item.removed) list.push({ id: 'edit', label: t('notes.thread.edit'), icon: 'pencil' })
  // While the owner's switch is off her public note counts as a friends' one: the bar says so where she would change it.
  list.push({ id: 'visibility', label: item.visibility === 'public' && !publicEnabled.value ? t('notes.level.paused') : t('notes.visibilitySheet.title'), icon: item.visibility === 'public' ? 'globe' : item.visibility === 'private' ? 'lock' : 'people' })
  return list
}

const levelNote = ref<NoteItem | null>(null)
const levelOpen = ref(false)
const blocking = ref<NoteItem | null>(null)
const blockOpen = ref(false)
const blockBusy = ref(false)
const blockError = ref<string | null>(null)

/** The bar buttons that open a sheet of this page's own (Delete and Report are the screen's). */
function takesAction(actionId: string, item: NoteItem): boolean {
  if (actionId === 'edit') {
    openEdit(item)
    return true
  }
  if (actionId === 'visibility') {
    levelNote.value = item
    levelOpen.value = true
    return true
  }
  if (actionId === 'block') {
    blocking.value = item
    blockError.value = null
    blockOpen.value = true
    return true
  }
  return false
}

// ------------------------------------------------------------------ editing a note

/**
 * The note whose words she is rewriting (`notes.thread.edit` in its bar). Its own composer reuse: the capsule over the thread becomes an edit
 * field holding her note, with Save and Cancel, and the thread's own composer steps aside while it is open (one line writes at a time).
 */
const editing = ref<NoteItem | null>(null)
const editText = ref('')
const editBusy = ref(false)
const editError = ref<NoteErrorCode | null>(null)

/** The capsule becomes the field of her note, holding what it says: `saveEdit` writes it, `cancelEdit` leaves it be. */
function openEdit(item: NoteItem) {
  if (!item.id || item.voice || item.removed) return
  editing.value = item
  editText.value = item.body
  editError.value = null
  notice.value = null
  void nextTick(() => document.querySelector<HTMLElement>('[data-testid="notesThread.edit"] textarea, [data-testid="notesThread.edit"] input')?.focus())
}
function cancelEdit() {
  editing.value = null
  editText.value = ''
  editError.value = null
}
/** The edit's answer, as `send`'s: a refusal is said above the thread and the field keeps her words. */
async function saveEdit() {
  const item = editing.value
  if (!item?.id || editBusy.value || !room.value || !chapter.value) return
  const body = editText.value
  if (!body.trim()) return
  editBusy.value = true
  editError.value = null
  const failed = await store.editNote(room.value.id, chapter.value.id, item.id, body)
  editBusy.value = false
  if (failed) {
    editError.value = failed
    notice.value = t(noteErrorKey(failed))
    return
  }
  cancelEdit()
}
// Sign-out, another chapter, a note that became a tombstone under her: the field does not outlive its note.
watch(items, (now) => {
  const open = editing.value
  if (!open) return
  const same = now.find((i) => i.key === open.key)
  if (!same || same.removed) cancelEdit()
})

const reportNote = screen.report

/** Blocks the author of a note: silent, both ways, everywhere (the People screens' own call); what was hers on this page is gone when it is read again. */
async function confirmBlock() {
  const item = blocking.value
  if (!item?.authorId || blockBusy.value) return
  blockBusy.value = true
  blockError.value = null
  const result = await social.block(item.authorId)
  if (result.error) {
    blockBusy.value = false
    blockError.value = result.error === 'offline' ? t('common.offline') : t('people.error')
    return
  }
  await refresh()
  blockBusy.value = false
  blockOpen.value = false
}

// ------------------------------------------------------------------ the screen's own lifecycle

// The Book's Notes page, the chapter opening when the veil lets her in, the first load, the thread read again when the app comes back to
// the front (this page has no channel): the screen mounts all of it and releases it when the page goes.
screen.start()
// What this page asks besides its thread: the Book (its title over the thread) and the Everyone switch.
// The reveal (docs/MOTION.md, "A chapter's notes"; utils/threadReveal.ts): a thread the store already held is
// drawn in its first frame, so it is revealed then — one motion for the whole thread, in place, never a
// per-message cascade (six notes and forty take the same `standard`). A thread that had to be read is left to
// the motion its own arrival plays, and a reload therefore still shows the skeletons.
onMounted(() => {
  if (!screen.revealed.value) return
  const reduced = prefersReducedMotion()
  // The scroller itself, never the list inside it: a `translateY` on the list would grow the scroller's own
  // content by that much and it would slide back at the end (utils/threadReveal.ts).
  revealThread(chat.value?.scroller ?? null, {
    duration: durationToken(reduced ? 'quick' : 'standard'),
    easing: easingToken('standard'),
    reduced,
  })
})
onMounted(() => {
  void books.load(bookId.value)
  void store.loadConfig()
})
</script>

<template>
  <!-- Not a chapter of this Book's notes (any more): one quiet answer. -->
  <div
    v-if="missing"
    class="relative min-h-dvh"
    data-testid="notes.thread.missing"
  >
    <UiTopBar
      :back-label="t('notes.thread.back')"
      back-testid="notes.thread.back"
      @back="back"
    />
    <FriendsNote
      heading
      :title="t('notes.missingTitle')"
      :text="t('notes.missingText')"
    >
      <UiButton
        tone="secondary"
        size="md"
        :to="notesPath(bookId)"
        data-testid="notes.thread.missingBook"
      >
        {{ t('notes.toNotes') }}
      </UiButton>
    </FriendsNote>
  </div>

  <!-- A veiled chapter: nothing of it is read. The number, why, and the one way in. -->
  <div
    v-else-if="view?.veiled"
    class="relative min-h-dvh"
    data-testid="notes.thread.veiled"
  >
    <UiTopBar
      :back-label="t('notes.thread.back')"
      back-testid="notes.thread.back"
      @back="back"
    />
    <FriendsNote
      heading
      :title="isEnd ? t('notes.thread.veiledEnd') : t('notes.thread.veiledTitle', { n: chapter?.position ?? '' })"
      :text="t('notes.thread.veiledText')"
    >
      <UiButton
        tone="secondary"
        size="md"
        data-testid="notes.thread.showAnyway"
        @click="showOpen = true"
      >
        {{ t('notes.showAnyway.action') }}
      </UiButton>
    </FriendsNote>
    <RoomShowAnyway
      v-model:open="showOpen"
      prefix="notes.showAnyway"
      :number="chapter?.position ?? ''"
      :end="isEnd"
      @show="showAnyway"
    />
  </div>

  <UiChatThread
    v-else
    ref="chat"
    :items="items"
    :status="status"
    :label="t('notes.thread.label', { title })"
    :offline="!online"
    :error="notice"
    :has-more="hasMore"
    :older-status="olderStatus"
    :load-older="loadOlder"
    :conversation-key="`${bookId}:${chapter?.id ?? ''}`"
    :head-shown="items.length === 0"
    :same-run="sameAuthorRun"
    class="notes-thread"
    testid="notesThread"
    landmark
    @click.capture="voicePress"
  >
    <template #top>
      <UiRoundButton
        class="pointer-events-auto"
        icon="back"
        :label="t('notes.thread.back')"
        data-testid="notes.thread.back"
        @click="back"
      />
      <h1
        class="absolute left-1/2 w-max -translate-x-1/2 text-center text-body font-medium wrap-anywhere"
        style="max-width: calc(100% - 2 * (var(--spacing-inset) + var(--size-touch) + var(--spacing-sm)))"
        data-testid="notes.thread.title"
      >
        {{ title }}<span
          v-if="book"
          class="figures block text-caption font-normal text-ink-muted"
          data-testid="notes.thread.book"
        >{{ book.title }}</span>
      </h1>
      <UiRoundButton
        class="pointer-events-auto"
        icon="repeat"
        :label="t('notes.thread.refresh')"
        :disabled="!online"
        data-testid="notes.thread.refresh"
        @click="refresh"
      />
    </template>

    <template #head>
      <p
        class="mx-auto max-w-prose px-xl py-xl text-center text-subhead text-ink-muted"
        data-testid="notes.thread.empty"
      >
        {{ isEnd ? t('notes.thread.emptyEnd') : t('notes.thread.empty', { n: chapter?.position ?? '' }) }}
      </p>
    </template>

    <template #message="{ item, signed, endsRun, reacting, placement, highlight, openReactions, closeReactions }">
      <p
        v-if="item.kind === 'system'"
        class="px-md py-xs text-center text-caption text-ink-faint italic"
        data-testid="notesThread.removed"
      >
        {{ noteOf(item).moderated ? t('notes.thread.moderated') : t('notes.thread.removed') }}
      </p>
      <UiBubble
        v-else
        :item="item"
        :read="false"
        :fresh="fresh.has(item.key)"
        :signed="signed && !item.mine"
        :sender="noteOf(item).author"
        :author="noteOf(item).author"
        :ends-run="endsRun"
        :can-react="true"
        :emojis="NOTE_EMOJI"
        :quote="quoteFor(noteOf(item))"
        :highlight="highlight"
        :actions="actionsOf(noteOf(item))"
        :reacting="reacting"
        :placement="placement"
        :veiled="veiledOf(item)"
        testid="notesThread"
        @react-open="openReactions"
        @react-close="closeReactions"
        @react="react"
        @action="action"
        @reply="answer"
        @retry="retry"
        @reveal="revealOf"
        @quote-tap="(id: string) => chat?.jumpTo(id)"
        @open="openMedia"
        @media-failed="mediaFailed"
      >
        <!-- Who wrote it, and a public note's globe: "Mira K. 🌐 Everyone" (hers: the mark alone, at her side). -->
        <template #sender="{ signed: named, sender }">
          <p
            v-if="(named && sender) || noteOf(item).effectiveVisibility === 'public'"
            class="flex items-center gap-xs px-xs pb-xs text-caption text-ink-faint"
            :class="item.mine && 'justify-end'"
            data-testid="notesThread.sender"
          >
            <span
              v-if="named && sender"
              data-testid="notesThread.name"
            >{{ sender }}</span>
            <span
              v-if="noteOf(item).effectiveVisibility === 'public'"
              class="inline-flex items-center gap-xxs"
              data-testid="notesThread.public"
            >
              <UiIcon
                name="globe"
                :size="14"
              /><span>{{ t('notes.level.public') }}</span>
            </span>
          </p>
        </template>
        <!-- A quote with an id is the base's. One without says what it is in the app's words: "A note you can't see" (no name, no jump), or the tombstone's. Both branches live in components/notes/Quote.vue: the body slot below draws the same quote above a note that holds a reference. -->
        <template #quote="{ quote, mine, tap }">
          <NotesQuote
            v-if="quote"
            :quote="quote"
            :mine="mine"
            testid="notesThread"
            @tap="tap"
          />
        </template>
        <!-- A page or line reference in a note is a chip (utils/pageRefs.ts, components/notes/PageRef.vue; the owner's direction A of
             docs/prototypes/page-refs/chips.html): the note keeps the body it was written in, and the chip only draws what he typed.
             `UiBubble`'s `#body` slot is the base's whole card and not the words alone, so it is taken only for a text note that holds a
             reference — and the card below is that same card copied: `@fabkho/ui` `app/components/ui/Bubble.vue`, the default body's
             wrapper (`relative rounded-lg px-inset py-sm text-body`, and `bg-ink text-on-ink` for her own or `edge bg-surface-raised
             text-ink shadow-raised` for theirs), its quote (`components/notes/Quote.vue`, the one home of both branches) and its words
             span (`block break-words whitespace-pre-wrap`). A UI bump checks it against that file; docs/plans/page-refs.md records why
             the app draws a card at all, and that a narrower `words` slot upstream is the clean fix. A voice note (`kind: 'media'`), a
             removed note (a system line, drawn above a bubble that is never made) and a text without a reference take no slot at all,
             so the base draws their body itself. While a spoiler is veiled the base's own body draws it too (with the veil's
             invisible/inert wrapper and Show anyway button), and the custom card takes over once it is revealed.
             The condition is the parent's — a slot's `v-if` cannot see the slot's own scope — and it asks for the message's
             key and whether it is still veiled; everything drawn inside is the slot's own `bodyItem`. -->
        <template
          v-if="chipsOf.get(item.key) && !veiledOf(item)"
          #body="{ item: bodyItem, quote: bodyQuote, tail: bodyTail, tapQuote }"
        >
          <div
            class="relative rounded-lg px-inset py-sm text-body"
            :class="[bodyTail, bodyItem.mine ? 'bg-ink text-on-ink' : 'edge bg-surface-raised text-ink shadow-raised']"
            data-testid="notesThread.bubble"
          >
            <NotesQuote
              v-if="bodyQuote"
              :quote="bodyQuote"
              :mine="bodyItem.mine"
              testid="notesThread"
              @tap="tapQuote"
            />
            <!-- The body's own characters, in order: a text run as it was typed, a reference as one chip. -->
            <span class="block break-words whitespace-pre-wrap">
              <template
                v-for="segment in chipsOf.get(bodyItem.key) ?? []"
                :key="segment.start"
              >
                <NotesPageRef
                  v-if="segment.kind === 'ref'"
                  :page-ref="segment.ref"
                  data-testid="notesThread.pageRef"
                />
                <template v-else>{{ segment.text }}</template>
              </template>
            </span>
          </div>
        </template>
        <template #face>
          <FriendsAvatar :card="{ id: item.authorId ?? '', name: noteOf(item).author, photo: noteOf(item).authorPhoto }" />
        </template>
        <!-- Her private note says so under the bubble; a note that was refused says why: "Try again" unless nothing can change it, and "Delete" for good. -->
        <template
          v-if="item.delivery === 'failed' || (item.mine && noteOf(item).visibility === 'private') || noteOf(item).editedAt"
          #meta="{ time, showTime }"
        >
          <time
            :datetime="item.createdAt"
            class="px-xs pt-xs text-caption text-ink-faint tabular-nums"
            :class="showTime ? '' : 'sr-only'"
          >{{ time }}</time>
          <!-- Her note was rewritten (`editedAt`): the caption says so, for anybody who may read it. -->
          <p
            v-if="noteOf(item).editedAt"
            class="px-xs text-caption text-ink-faint"
            data-testid="notesThread.edited"
          >
            {{ t('notes.thread.edited') }}
          </p>
          <p
            v-if="item.mine && noteOf(item).visibility === 'private'"
            class="flex items-center justify-end gap-xxs px-xs pt-xs text-caption text-ink-faint"
            data-testid="notesThread.private"
          >
            <UiIcon
              name="lock"
              :size="14"
            /><span>{{ t('notes.level.private') }}</span>
          </p>
          <template v-if="item.delivery === 'failed'">
            <p
              class="max-w-[78%] px-xs pt-xs text-right text-caption text-error"
              role="status"
              data-testid="notesThread.failed"
            >
              {{ item.error }} {{ item.permanent ? t('notes.thread.notSentFinal') : t('uiText.chat.retryHint') }}
            </p>
            <div class="flex justify-end gap-xs">
              <button
                v-if="!item.permanent"
                type="button"
                class="min-h-(--size-touch) px-xs text-caption text-accent-ink focus-visible:outline-2 focus-visible:outline-accent"
                data-testid="notesThread.retry"
                @click="retry(item.key)"
              >
                {{ t('notes.thread.retry') }}
              </button>
              <button
                type="button"
                class="min-h-(--size-touch) px-xs text-caption text-error focus-visible:outline-2 focus-visible:outline-accent"
                :aria-label="t('notes.thread.discardLabel')"
                data-testid="notesThread.discard"
                @click="discard(item.key)"
              >
                {{ t('notes.thread.discard') }}
              </button>
            </div>
          </template>
        </template>
      </UiBubble>
    </template>

    <template #composer>
      <!-- She is rewriting one of her notes: the capsule is that note's field, and the thread's own composer waits behind it. -->
      <div
        v-if="editing"
        class="edit-bar"
        data-testid="notesThread.edit"
      >
        <p
          v-if="editError"
          class="mx-auto max-w-prose px-xl pb-xs text-center text-footnote text-error"
          role="status"
          data-testid="notesThread.editError"
        >
          {{ t('notes.thread.editFailed') }} {{ t(noteErrorKey(editError)) }}
        </p>
        <UiComposer
          v-model="editText"
          compact
          :note="t('notes.thread.editTitle')"
          :note-label="t('notes.thread.edit')"
          :placeholder="t('notes.thread.editTitle')"
          :label="t('notes.thread.editTitle')"
          :max="2000"
          testid="notesThread.edit"
          @send="saveEdit"
          @dismiss-note="cancelEdit"
        />
        <div class="edit-actions">
          <button
            type="button"
            class="min-h-(--size-touch) px-sm text-caption text-ink-muted"
            data-testid="notesThread.editCancel"
            @click="cancelEdit"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            type="button"
            class="min-h-(--size-touch) px-sm text-caption text-accent-ink disabled:text-ink-faint"
            :disabled="editBusy || !editText.trim()"
            data-testid="notesThread.editSave"
            @click="saveEdit"
          >
            {{ editBusy ? t('notes.thread.editing') : t('notes.thread.editSave') }}
          </button>
        </div>
      </div>
      <div
        v-else
        ref="composerDock"
      >
        <!-- The line over the capsule while the note is on Everyone: it describes the state, it does not nag (no sheet, no dialog). -->
        <p
          v-if="level === 'public'"
          class="mx-auto max-w-prose px-xl pb-xs text-center text-footnote text-ink-muted"
          role="status"
          data-testid="notes.level.notice"
        >
          {{ t('notes.level.publicNotice') }}
        </p>
        <NotesComposerRail
          v-model:draft="text"
          v-model:spoiler="spoiler"
          :gif-open="gifOpen"
          @photo="pickPhoto"
          @gif="gifOpen = true"
        />
        <UiComposer
          v-model="text"
          v-model:send-as="sendAs"
          :send-options="sendOptions"
          :placeholder="isEnd ? t('notes.thread.placeholderEnd') : t('notes.thread.placeholder', { n: chapter?.position ?? '' })"
          :label="t('notes.thread.composerLabel')"
          :max="2000"
          :quote="replyChip"
          :voice-max-ms="voiceMaxMs"
          testid="notesThread"
          @send="send"
          @voice="sendVoice"
          @voice-error="notice = $event"
          @cancel-quote="replyTo = null"
        />
      </div>
    </template>

    <UiConfirm
      v-model:open="deleteOpen"
      :title="t('notes.thread.deleteTitle')"
      :text="deleteText"
      :action="deleteBusy ? t('notes.thread.deleting') : t('notes.thread.delete')"
      :busy="deleteBusy"
      :error="deleteError ? t(noteErrorKey(deleteError)) : null"
      :offline="!online"
      testid="notes.thread.delete"
      @confirm="confirmDelete"
    />
    <UiConfirm
      v-model:open="blockOpen"
      :title="t('people.blockTitle', { name: blocking?.author?.trim() || t('member.someone') })"
      :text="t('people.blockText')"
      :action="t('people.blockConfirm')"
      :busy="blockBusy"
      :error="blockError"
      :offline="!online"
      testid="notes.thread.block"
      @confirm="confirmBlock"
    />
    <RoomReportSheet
      v-model:open="reportOpen"
      prefix="notes.report"
      :message-id="reportId"
      :send="reportNote"
      :error-key="(code) => noteErrorKey(code as NoteErrorCode)"
    />
    <NotesVisibilitySheet
      v-if="room && chapter"
      v-model:open="levelOpen"
      :room-id="room.id"
      :section-id="chapter.id"
      :note-id="levelNote?.id ?? null"
      :visibility="levelNote?.visibility ?? 'friends'"
      :voice="levelNote?.voice ?? false"
    />
  </UiChatThread>

  <!-- The rail's chips open these three: the hidden file input behind Photo, the GIF palette (KLIPY through `klipy-gif`), and the
       full-screen viewer a photo or a GIF opens (a photo only once its URL is signed). -->
  <input
    ref="photoInput"
    type="file"
    :accept="PHOTO_ACCEPT"
    class="sr-only"
    tabindex="-1"
    aria-hidden="true"
    :aria-label="t('notes.rail.photoLabel')"
    data-testid="notesThread.photoInput"
    @change="photoPicked"
  >
  <NotesGifPicker
    v-model:open="gifOpen"
    :dock="composerDock"
    :search="gifSearch"
    :feeds="gifFeeds"
    :placeholder="t('notes.gif.search')"
    :hint="t('notes.gif.hint')"
    :close-label="t('notes.media.close')"
    @pick="pickGif"
  />
  <UiMediaViewer
    :open="!!viewer"
    :url="viewer?.url ?? null"
    :label="viewer?.label ?? ''"
    :dialog-label="t('notes.media.dialog')"
    :close-label="t('notes.media.close')"
    testid="notesThread.viewer"
    @close="viewer = null"
  />
</template>

<style scoped>
/* The bar (reactions, Reply, Copy, then Who can see this or Report and Block) is wider than a 360 px phone beside a face: it stops at the screen's edge and scrolls,
   its arrow keys and its focus bring a button into view, instead of running off the screen. */
/* The field of an edit and its two words: the capsule over the thread, its actions under it, never off the screen. */
.edit-bar {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xxs);
}
.edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--spacing-xs);
  padding-inline: var(--spacing-md);
}
/* The capsule's own send arrow is not the edit's: its two actions are the named pair under it (and Enter saves from the field). */
.edit-bar :deep([data-testid='notesThread.edit.send']) {
  display: none;
}
/* Her own note is an ink ground: the chip's words are on-ink at 74 %, like every other muted word on it, instead of the ink the chip
   is drawn in on theirs (components/notes/PageRef.vue, direction A's inversion in the prototype; a confirmed ring is a quarter of it). */
.notes-thread :deep([data-mine] .page-ref) {
  color: color-mix(in srgb, var(--color-on-ink) 74%, transparent);
}
.notes-thread :deep([data-mine] .page-ref.is-confirmed) {
  box-shadow: inset 0 0 0 var(--stroke-hairline) color-mix(in srgb, var(--color-on-ink) 24%, transparent);
}
.notes-thread :deep([data-testid$='.reactionBar']) {
  max-width: calc(100vw - var(--spacing-xxl) - var(--spacing-lg));
  overflow-x: auto;
  scrollbar-width: none;
}
</style>
