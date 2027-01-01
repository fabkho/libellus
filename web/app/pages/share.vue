<script setup lang="ts">
// The Web Share Target (issue #91): sharing a link or text to BetterReads from Goodreads, Amazon, a browser or a bookstore app opens `/share?title=&text=&url=` (the service worker turns the manifest's POST into that GET, public/sw-share.js). The page reads what was shared, finds the Book and goes to its page, or to the search palette with the words typed in when no Book is certain; either way it replaces itself in the history, so Back never lands on a page that only redirects.
// EPUB files shared to BetterReads (issue #131) arrive as `/share?ebooks=<id>`: the service worker kept them on the device and the page lists them (names and sizes) and asks "Add N ebooks shared to BetterReads?", previewing under each file the Book it fits (the member's Library, read once, only metadata; nothing is taken in yet) or that it needs her. Only the tap on Add takes them in (copies them, links what fits): one file that linked to one Book opens that Book, where "on this device" and Read now show it; anything else goes to the ebooks page, which says what happened ("3 ebooks · 2 linked · 1 needs you"); Not now deletes them. Any page on the web can POST to /share, so nothing is imported without that tap (security round, October 2026, F4). `ebooks=missed`: the share came before the service worker was there to keep the files (functions/share.js), or held nothing it keeps.
// Signed out, the share is kept through the sign-in (middleware/auth.global.ts) and comes back here once the member is in.
import { bookKey } from '~/data/books'
import type { EbookReport } from '~/data/ebooks/ebooks'
import { sizeLabel, type PendingShare, type SharedMatch, type SharedPreview } from '~/data/ebooks/shared'
import { useEbooksStore } from '~/stores/ebooks'
import { useLibraryStore } from '~/stores/library'
import { useShareStore } from '~/stores/share'
import { LAUNCH_QUERY, LAUNCH_SEARCH } from '~/utils/launch'
import { forgetPending, takePending } from '~/utils/pendingLink'
import type { SharedPayload } from '~/utils/shared'

definePageMeta({ layout: false, screen: 'share' })

const { t } = useI18n()
const route = useRoute()
const share = useShareStore()
const ebooks = useEbooksStore()
const library = useLibraryStore()

useHead({ title: () => t('share.title') })

const first = (value: unknown): string | null => (Array.isArray(value) ? first(value[0]) : typeof value === 'string' ? value : null)

const takingEbooks = ref(false)
/** The files waiting under the address's `ebooks=`, shown for the member to confirm. */
const confirming = ref<PendingShare | null>(null)
/** What each waiting file fits, by its index, once the metadata and the Library have been read (may arrive after the list). */
const previews = ref<SharedPreview | null>(null)
const status = computed(() => {
  if (!takingEbooks.value) return t('share.finding')
  const busy = ebooks.busy
  return busy && busy.total > 1 ? t('share.takingMany', { done: busy.done, total: busy.total }) : t('share.taking')
})

function matchFor(index: number): SharedMatch | null {
  return previews.value?.[index] ?? null
}

/** The quiet line under a file: the Book it fits, one that already has an ebook, its candidates, none, or unreadable. */
function matchLabel(match: SharedMatch | null): string {
  switch (match?.kind) {
    case 'linked':
      return t('share.matchLinked', { title: match.title })
    case 'copy':
      return t('share.matchCopy', { title: match.title })
    case 'ambiguous':
      return t('ebooks.couldBe', { count: match.count }, match.count)
    case 'none':
      return t('ebooks.noMatch')
    case 'unreadable':
      return t('share.matchUnreadable')
    default:
      return ''
  }
}

/** The member's tap on Add: the only way a shared file reaches her device. */
async function addShared() {
  const waiting = confirming.value
  if (!waiting || takingEbooks.value) return
  takingEbooks.value = true
  let done: EbookReport | null = null
  try {
    done = await ebooks.takeShared(waiting.id)
  } catch {
    // The files stay in the service worker's cache for the next try; the ebooks page shows what there is.
  }
  confirming.value = null
  previews.value = null
  // One file that linked to one Book opens it: where she sees it is connected (Read now, "on this device").
  // A share of several, or one that waits for her, goes to Ebooks and its report.
  const linked = done && done.total === 1 && done.linked === 1 ? ebooks.records.find((record) => record.id === done.ids[0] && record.state === 'linked') : null
  const entry = linked?.bookId ? library.entryForBook(linked.bookId) : null
  if (entry) return void (await navigateTo(`/book/${bookKey(entry.book)}`, { replace: true }))
  await navigateTo('/ebooks', { replace: true })
}

/** Not now: the shared files are deleted, nothing is taken in. */
async function dropShared() {
  const waiting = confirming.value
  confirming.value = null
  previews.value = null
  if (waiting) await ebooks.dropShared(waiting.id).catch(() => undefined)
  await navigateTo('/', { replace: true })
}

onMounted(async () => {
  const fromAddress: SharedPayload = {
    title: first(route.query.title),
    text: first(route.query.text),
    url: first(route.query.url),
    ebooks: first(route.query.ebooks),
  }
  const shared = fromAddress.title || fromAddress.text || fromAddress.url || fromAddress.ebooks ? fromAddress : takePending(window.localStorage, 'share')
  // A share in the address replaces any kept from before.
  forgetPending(window.localStorage, 'share')
  if (!shared) return void (await navigateTo('/', { replace: true }))

  if (shared.ebooks) {
    if (shared.ebooks === 'missed' || !ebooks.supported) return void (await navigateTo({ path: '/ebooks', query: { missed: '1' } }, { replace: true }))
    // Nothing is taken in here: the files wait for the tap (`addShared`); the preview only reads.
    const id = shared.ebooks
    const waiting = await ebooks.pendingShared(id).catch(() => null)
    if (!waiting) return void (await navigateTo({ path: '/ebooks', query: { missed: '1' } }, { replace: true }))
    confirming.value = waiting
    void ebooks
      .previewShared(id)
      .then((found) => {
        if (confirming.value?.id === id) previews.value = found
      })
      .catch(() => undefined)
    return
  }

  const outcome = await share.resolve(shared)
  if (outcome.kind === 'book') await navigateTo(`/book/${bookKey(outcome.book)}`, { replace: true })
  else await navigateTo({ path: '/', query: { [LAUNCH_SEARCH]: '1', ...(outcome.query ? { [LAUNCH_QUERY]: outcome.query } : {}) } }, { replace: true })
})
</script>

<template>
  <main class="screen-inset flex min-h-dvh flex-col items-center justify-center gap-lg text-center">
    <p
      class="font-serif text-wordmark font-regular lowercase italic"
      data-testid="share.brand"
    >
      {{ t('app.name') }}
    </p>
    <section
      v-if="confirming && !takingEbooks"
      class="flex w-full max-w-(--size-max-content) flex-col gap-md"
      data-testid="share.confirm"
    >
      <header class="flex flex-col gap-sm">
        <h1
          class="text-balance text-title"
          data-testid="share.confirmTitle"
        >
          {{ t('share.confirmTitle', { count: confirming.files.length }, confirming.files.length) }}
        </h1>
        <p class="text-balance text-subhead text-ink-muted">
          {{ t('share.confirmText') }}
        </p>
      </header>
      <div class="flex flex-col gap-sm">
        <ul
          class="rounded-lg bg-surface-raised px-inset text-left edge-faint"
          role="list"
          data-testid="share.files"
        >
          <li
            v-for="file in confirming.files"
            :key="file.index"
            class="flex flex-col gap-xxs border-hairline py-ms not-first:border-t-(length:--stroke-hairline)"
            data-testid="share.file"
          >
            <div class="flex items-baseline justify-between gap-sm">
              <span
                class="min-w-0 truncate text-body"
                :title="file.name"
              >{{ file.name }}</span>
              <span class="figures shrink-0 text-caption text-ink-muted">{{ sizeLabel(file.size) }}</span>
            </div>
            <p
              v-if="matchFor(file.index)"
              class="text-caption text-ink-muted wrap-anywhere"
              :data-kind="matchFor(file.index)?.kind"
              data-testid="share.match"
            >
              {{ matchLabel(matchFor(file.index)) }}
            </p>
          </li>
        </ul>
        <p
          v-if="confirming.skipped"
          class="text-caption text-ink-faint"
          data-testid="share.skipped"
        >
          {{ t('share.skipped', { count: confirming.skipped }, confirming.skipped) }}
        </p>
      </div>
      <div class="flex flex-col gap-sm">
        <UiButton
          block
          data-testid="share.add"
          @click="addShared"
        >
          {{ t('share.add') }}
        </UiButton>
        <UiButton
          tone="plain"
          block
          data-testid="share.notNow"
          @click="dropShared"
        >
          {{ t('share.notNow') }}
        </UiButton>
      </div>
    </section>
    <p
      v-else
      class="text-subhead text-ink-muted"
      role="status"
      data-testid="share.status"
    >
      {{ status }}
    </p>
  </main>
</template>
