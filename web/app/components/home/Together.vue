<script setup lang="ts">
// "Reading together" on Home (docs/plans/buddy-read-shared.md W5): active buddy reads as raised rows (cover, title, reader count, Section, unread comments as number not words, part 5.5); row opens room; waiting invitations sit above (TogetherInvitations, lazy).
// Read on Home open and when back on screen (`my_buddy_reads()`, stores/buddyInvites.ts, shared with header lamp dot); no Realtime/chat here, unread counts as old as last visit/room unless in room; offline keeps last read.
// Test ids: `home.together`, `home.togetherCount`, `home.togetherRow`, `home.togetherRow.unread`; invitations use `buddyInvites*`.
import { useBuddyInvitesStore } from '~/stores/buddyInvites'
import type { BuddyCard } from '~/data/buddyReads'
import { homeReads, whereWords } from '~/utils/buddyEntry'
import { roomPath } from '~/utils/buddyRoute'

// Direct, as the other Home cards: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const { t } = useI18n()
const invites = useBuddyInvitesStore()
const headingId = useId()

const rows = computed(() => homeReads(invites.reads))
/** The copy question after Join is a sheet of the invitations' component: the card stays while it is open, though the invitation has left. */
const copying = ref(false)
/** The invitations' component (and with it the big store) is loaded the first time one waits, and stays for the sheet it holds. */
const inviteSeen = ref(false)
watch(() => invites.count, (count) => count > 0 && (inviteSeen.value = true), { immediate: true })
const show = computed(() => rows.value.length > 0 || invites.count > 0 || copying.value)

/** Reads her list: the store keeps one reading in flight, and the first showing and the page's activation come together. */
const load = () => invites.load({ force: true })
onMounted(() => void load())
// Home is kept alive: coming back asks again.
onActivated(() => void load())

const readers = (read: BuddyCard) => t('together.count.readers', { count: read.memberCount }, read.memberCount)
const where = (read: BuddyCard) => {
  const words = whereWords(read.where)
  return t(words.key, words.values)
}
</script>

<template>
  <UiReveal :show="show">
    <section
      :aria-labelledby="headingId"
      data-testid="home.together"
      data-page-reveal-item
    >
      <div class="flex h-(--size-touch) items-center justify-between">
        <h2
          :id="headingId"
          class="eyebrow"
        >
          {{ t('together.card.title') }}
        </h2>
        <span
          v-if="rows.length"
          class="eyebrow text-ink-faint"
          data-testid="home.togetherCount"
        >{{ rows.length }}</span>
      </div>
      <LazyTogetherInvitations
        v-if="inviteSeen"
        v-model:copying="copying"
        bare
        :load="false"
      />
      <ul
        v-if="rows.length"
        class="flex flex-col gap-ms"
        :class="invites.count && 'mt-ms'"
      >
        <li
          v-for="(read, index) in rows"
          :key="read.id"
        >
          <UiPressLink
            :to="roomPath(read.id)"
            class="flex items-center gap-ms rounded-lg bg-surface-raised p-ms shadow-raised edge-faint"
            data-testid="home.togetherRow"
          >
            <UiBookCover
              decorative
              :title="read.book.title"
              :authors="read.book.authors"
              v-bind="coverImage(read.book, 'sm', coverHosts)"
              :thumbhash="read.book.coverThumbhash"
              :colors="read.book.coverColors"
              size="sm"
              :eager="index < 2"
            />
            <span class="flex min-w-0 flex-1 flex-col gap-xxs">
              <span class="book-title line-clamp-2 text-subhead">{{ read.book.title }}</span>
              <span class="text-caption text-ink-muted wrap-anywhere">
                {{ readers(read) }}<span aria-hidden="true"> · </span><span class="sr-only">, </span>{{ where(read) }}
              </span>
            </span>
            <TogetherUnreadBadge
              :count="read.unread"
              :label="t('together.entry.unread', { count: read.unread })"
            />
            <UiIcon
              name="chevron"
              :size="15"
              bold
              class="shrink-0 text-ink-ghost"
            />
          </UiPressLink>
        </li>
      </ul>
    </section>
  </UiReveal>
</template>
