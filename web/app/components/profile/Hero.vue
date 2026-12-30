<script setup lang="ts">
// The top of the Profile (issue #78, B's hero): the member's initials large in
// a ring, her name (or the address while she has none), since when she reads
// here, and the Library in one mono line — read · reading · want to read.
// The name is a button too (`name`): the shortcut to the Name row's sheet (components/shell/NameSheet.vue,
// opened by the page), quiet — a small pencil after it, an underline while pressed — and 44 px high.
// While the reading record loads (`loading`) the two lines under the name
// are placeholders; the "since" line closes if it turns out to have nothing
// to say (docs/MOTION.md, Loading). The ring shows her photo where she has
// one (#156), over the initials (the header's small copy first, the large one once the push has landed); tapping it is the way to add or change it
// (`photo`, components/profile/Photo.vue), disabled offline like every write.
import { useAvatarStore } from '~/stores/avatar'
import { useProfileLinksStore } from '~/stores/profileLinks'
import { useSessionStore } from '~/stores/session'
import { afterTransition } from '~/utils/viewTransition'

const props = withDefaults(
  defineProps<{
    since: string | null
    read: number
    reading: number
    want: number
    loading?: boolean
    /** Whether a "since" line is likely while loading (a member with something finished). */
    expectSince?: boolean
  }>(),
  { loading: false, expectSince: true },
)
const emit = defineEmits<{ photo: []; name: [] }>()
const arriving = useArrival(() => props.loading)

const { t } = useI18n()
const session = useSessionStore()
const { count, monthYear } = useFigures()
const initials = computed(() => initialsOf(session.member?.email ?? '', session.member?.name))
const avatar = useAvatarStore()
onMounted(() => void avatar.load())
// The large copy is decoded only once the push has landed (`afterTransition`): not under the moving ring.
const sharp = ref(false)
onMounted(() => void afterTransition().then(() => (sharp.value = true)))
const online = useOnline()
// Her profile links (WP-22) under the library line, once they are known: one quiet "Socials" chip that opens them.
const profileLinks = useProfileLinksStore()
onMounted(() => void profileLinks.load())
const ownLinks = computed(() => profileLinks.own?.links ?? [])
// Safari does not focus a button when it is tapped, and the sheet gives focus back to what had it
// when it opened (useModalLayer, the UI base's): so the name takes it first and gets it back.
function editName(event: MouseEvent) {
  ;(event.currentTarget as HTMLElement).focus({ preventScroll: true })
  emit('name')
}
const shown = computed(() => session.member?.name ?? session.member?.email ?? '')
</script>

<template>
  <section
    class="relative flex flex-col items-center px-xl pt-sm text-center"
    data-testid="profile.hero"
  >
    <!-- As the header's avatar: the name starts with the initials drawn in the ring (WCAG 2.5.3). -->
    <button
      type="button"
      class="ring relative flex items-center justify-center rounded-pill disabled:cursor-default"
      :aria-label="t('photo.avatarLabel', { initials })"
      :disabled="!online"
      data-testid="profile.avatar"
      @click="emit('photo')"
    >
      <!-- The ring's shadow lies under the photo and fades in with the page: only the plain round photo
           is named for the View Transition (the header's avatar is the same shape), so the two scale uniformly. -->
      <span
        class="pointer-events-none absolute inset-0 rounded-pill shadow-cover"
        aria-hidden="true"
      />
      <span
        class="figures relative flex size-full items-center justify-center overflow-hidden rounded-pill bg-surface-raised text-title text-ink-muted"
        aria-hidden="true"
        data-profile-avatar
      >
        <span data-testid="profile.initials">{{ initials }}</span>
        <!-- The header's photo (the small copy), drawn as the Profile opens: its picture is already decoded there,
             so the new state of the push has it, where the large one would pop in after. -->
        <img
          v-if="avatar.small"
          :src="avatar.small"
          alt=""
          draggable="false"
          class="absolute inset-0 size-full object-cover"
          data-testid="profile.avatarSeed"
        >
        <!-- The large copy over it once the transition (if any) has landed: the same picture, sharper. -->
        <img
          v-if="sharp && avatar.large"
          :src="avatar.large"
          alt=""
          draggable="false"
          class="absolute inset-0 size-full object-cover"
          data-testid="profile.avatarPhoto"
        >
        <span class="pointer-events-none absolute inset-0 rounded-pill edge" />
      </span>
    </button>
    <h1
      class="mt-md flex max-w-full justify-center text-title"
      data-testid="profile.title"
    >
      <button
        type="button"
        class="name-edit group relative my-(--name-edit-gap) flex min-h-(--size-touch) max-w-full min-w-(--size-touch) items-center justify-center"
        :aria-label="`${shown}, ${t('profile.editName')}`"
        data-testid="profile.nameEdit"
        @click="editName"
      >
        <span class="truncate decoration-1 underline-offset-4 group-active:underline">{{ shown }}</span>
        <UiIcon
          name="pencil"
          :size="14"
          class="pointer-events-none absolute left-full ml-xs text-ink-faint"
        />
      </button>
    </h1>
    <UiReveal
      :show="(loading && expectSince) || !!since"
      class="w-full"
    >
      <p
        v-if="since"
        class="mt-xs text-body text-ink-muted"
        :class="{ arrive: arriving }"
        data-testid="profile.since"
      >
        {{ t('profile.since', { date: monthYear(since) }) }}
      </p>
      <p
        v-else
        class="line body-line mt-xs"
        aria-hidden="true"
      >
        <span class="skeleton wave w-1/2" />
      </p>
    </UiReveal>
    <p
      v-if="loading"
      class="line eyebrow-line mt-sm w-full"
      aria-hidden="true"
    >
      <span
        class="skeleton wave w-2/3"
        :style="{ '--wave': 0.1 }"
      />
    </p>
    <p
      v-else
      class="eyebrow mt-sm"
      :class="{ arrive: arriving }"
      data-testid="profile.library"
    >
      {{ t('profile.library', { read: count(read), reading: count(reading), want: count(want) }) }}
    </p>
    <UiReveal
      :show="ownLinks.length > 0"
      class="mt-xs w-full"
    >
      <ProfileSocialMenu
        :links="ownLinks"
        testid="profile.socials"
      />
    </UiReveal>
  </section>
</template>

<style scoped>
/* A placeholder line at the height of the text it stands for, centred like it. */
.line {
  display: flex;
  align-items: center;
  justify-content: center;
}
.line > * {
  height: 62%;
}
.body-line {
  height: var(--text-body--line-height);
}
.eyebrow-line {
  height: var(--text-eyebrow--line-height);
}
.name-edit {
  /* The 44 px button sits in the heading's own line: the room it adds over the text is taken back. */
  --name-edit-gap: calc((var(--text-title--line-height) - var(--size-touch)) / 2);
}
.ring {
  width: var(--size-cover-md);
  height: var(--size-cover-md);
}
</style>
