/**
 * The copy, deep links and tags of push notifications (docs/plans/push-notifications.md §5).
 *
 * Pure: the database decides which event a member gets and whether it is still wanted; this maps an event to the
 * short notification (actor display name only, never note/review text, never a book title) in English or German,
 * and a same-origin path for the tap. Tests pin every kind in both languages and that no message carries more than
 * the actor's display name.
 */

export const PUSH_KINDS = [
  'follow_request',
  'follow_accepted',
  'like',
  'note_reply',
  'buddy_invite',
  'buddy_reply',
  'reading_goal',
] as const

export type PushKind = (typeof PUSH_KINDS)[number]

export type PushLocale = 'en' | 'de'

/** What the Edge Function reads from public.push_event_delivery (service role only). */
export type Delivery = {
  id: string
  kind: PushKind
  member_id?: string | null
  subject_id?: string | null
  subject_date?: string | null
  wanted: boolean
  /** The actor's display name; the wire field keeps its historical name for compatibility. */
  actor_first_name?: string | null
  url?: string | null
  ttl_seconds?: number | null
  subscriptions: Subscription[]
}

export type Subscription = {
  id: string
  endpoint: string
  p256dh: string
  auth: string
  locale?: string | null
}

/** The JSON the service worker shows (web/public/sw-push.js). */
export type Message = {
  kind: PushKind
  title: string
  body: string
  url: string
  tag: string
  lang: PushLocale
}

export function isPushKind(value: unknown): value is PushKind {
  return typeof value === 'string' && (PUSH_KINDS as readonly string[]).includes(value)
}

/** The actor's display name: trimmed, inner whitespace collapsed, 80 characters at most; never an email. */
export function displayNameOf(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim().replace(/\s+/g, ' ').slice(0, 80).trim()
}

/** An app path only: starts with one slash, not a protocol-relative or backslash path, 200 characters at most. */
export function safePath(value: unknown, fallback = '/'): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback
  return value.slice(0, 200)
}

export function localeOf(value: unknown): PushLocale {
  return value === 'de' ? 'de' : 'en'
}

/** Default tap target per kind, used when the database's path is missing or not an app path. */
export function defaultPath(kind: PushKind): string {
  if (kind === 'follow_request' || kind === 'follow_accepted') return '/friends/people'
  if (kind === 'like') return '/friends'
  if (kind === 'buddy_invite' || kind === 'buddy_reply') return '/friends'
  if (kind === 'reading_goal') return '/'
  return '/'
}

/** The thread a notification belongs to: one chat-like thread per object, so a second one replaces the first on the device. */
export function threadOf(kind: PushKind, url: string, subjectId?: string | null, subjectDate?: string | null): string {
  if (kind === 'follow_request') return 'follow-request'
  if (kind === 'follow_accepted') return 'follow-accepted'
  if (kind === 'like') return subjectId ? `like:${subjectId}` : 'like'
  if (kind === 'reading_goal') return subjectDate ? `reading-goal:${subjectDate}` : 'reading-goal'
  if (kind === 'note_reply') return `note:${url}`
  if (kind === 'buddy_invite' || kind === 'buddy_reply') {
    const read = /^\/together\/([0-9a-f-]{36})/i.exec(url)?.[1]
    return read ? `buddy:${read}` : 'buddy'
  }
  return kind
}

type Copy = { title: string; body: (name: string) => string }

const COPY: Record<PushKind, Record<PushLocale, Copy>> = {
  follow_request: {
    en: { title: 'New follow request', body: (name) => `${name} wants to follow you.` },
    de: { title: 'Neue Anfrage', body: (name) => `${name} möchte dir folgen.` },
  },
  follow_accepted: {
    en: { title: 'Follow request accepted', body: (name) => `${name} accepted your follow request.` },
    de: { title: 'Anfrage angenommen', body: (name) => `${name} hat deine Anfrage angenommen.` },
  },
  like: {
    en: { title: 'New like', body: (name) => `${name} liked your finished book.` },
    de: { title: 'Neues Like', body: (name) => `${name} gefällt dein beendetes Buch.` },
  },
  note_reply: {
    en: { title: 'New reply', body: (name) => `${name} replied to your note.` },
    de: { title: 'Neue Antwort', body: (name) => `${name} hat auf deine Notiz geantwortet.` },
  },
  buddy_invite: {
    en: { title: 'Buddy read invitation', body: (name) => `${name} invited you to a buddy read.` },
    de: { title: 'Einladung zum Buddy-Read', body: (name) => `${name} hat dich zu einem Buddy-Read eingeladen.` },
  },
  buddy_reply: {
    en: { title: 'New reply in your buddy read', body: (name) => `${name} replied to you in a buddy read.` },
    de: { title: 'Neue Antwort im Buddy-Read', body: (name) => `${name} hat dir in einem Buddy-Read geantwortet.` },
  },
  reading_goal: {
    en: { title: 'Time to read', body: () => 'Your reading goal for today is still open — read a few pages?' },
    de: { title: 'Zeit zum Lesen', body: () => 'Dein Leseziel für heute ist noch offen – lies noch ein paar Seiten?' },
  },
}

export function messageFor(delivery: Pick<Delivery, 'kind' | 'actor_first_name' | 'url' | 'subject_id' | 'subject_date'>, locale: string): Message {
  const lang = localeOf(locale)
  const kind = isPushKind(delivery.kind) ? delivery.kind : 'like'
  const copy = COPY[kind][lang]
  const name = displayNameOf(delivery.actor_first_name) || (lang === 'de' ? 'Jemand' : 'Someone')
  const url = safePath(delivery.url, defaultPath(kind))
  return {
    kind,
    title: copy.title,
    body: copy.body(name),
    url,
    tag: threadOf(kind, url, delivery.subject_id, delivery.subject_date),
    lang,
  }
}

/**
 * The push services Web Push may post to (Apple, Google/Chrome, Mozilla). Tests may add hosts via
 * PUSH_EXTRA_ENDPOINT_HOSTS; anything else is not sent to, so a stored subscription cannot make the function post elsewhere.
 */
const PUSH_SERVICE_HOSTS = [
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
]

export function endpointAllowed(endpoint: string, extraHosts: string[] = []): boolean {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  const host = url.hostname.toLowerCase()
  if (extraHosts.includes(host)) return url.protocol === 'https:' || url.protocol === 'http:'
  return url.protocol === 'https:' && PUSH_SERVICE_HOSTS.some((re) => re.test(host))
}

export function parseHosts(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean)
}
