<script setup lang="ts">
// Who to invite to a buddy read: her followed people to tick (UiCheckList); the database skips whoever
// cannot be invited afterwards. `v-model` ticked ids; props exclude, max (11 minus those in), label, testid
// (`.list`, `.more`, `.empty`, `.allIn`). People page in from the social store; offline shows what is cached.
import type { MemberCard } from '~/data/socialShapes'
import { useSocialStore } from '~/stores/social'

const model = defineModel<string[]>({ required: true })
const props = withDefaults(defineProps<{ exclude?: readonly string[]; max?: number; label: string; testid?: string }>(), { exclude: () => [], max: undefined, testid: 'buddyPicker' })

const { t } = useI18n()
const social = useSocialStore()
const online = useOnline()

onMounted(() => void social.loadPeople())

const options = computed(() =>
  (social.people?.following ?? [])
    .filter((card) => !props.exclude.includes(card.id))
    .map((card: MemberCard) => ({ id: card.id, label: card.name?.trim() || t('member.someone'), face: card })),
)
const loaded = computed(() => social.people !== null)
const more = computed(() => loaded.value && !social.peopleEnded.following)
const loadingMore = ref(false)
async function showMore() {
  loadingMore.value = true
  await social.loadMorePeople('following').finally(() => (loadingMore.value = false))
}
</script>

<template>
  <div
    class="flex flex-col gap-sm"
    :data-testid="testid"
  >
    <UiCheckList
      v-if="options.length"
      v-model="model"
      :label="label"
      :options="options"
      :max="max"
      :testid="`${testid}.list`"
    >
      <template #face="{ option }">
        <FriendsAvatar :card="option.face as MemberCard" />
      </template>
    </UiCheckList>
    <p
      v-else-if="loaded && social.people?.following.length"
      class="text-subhead text-ink-muted"
      :data-testid="`${testid}.allIn`"
    >
      {{ t('together.picker.allIn') }}
    </p>
    <p
      v-else-if="loaded"
      class="text-subhead text-ink-muted"
      :data-testid="`${testid}.empty`"
    >
      {{ t('together.picker.empty') }}
    </p>
    <p
      v-else-if="!online"
      class="text-subhead text-ink-muted"
      role="status"
    >
      {{ t('together.picker.offline') }}
    </p>
    <div
      v-if="more && options.length"
      class="flex"
    >
      <UiButton
        tone="plain"
        size="md"
        :disabled="loadingMore || !online"
        :offline="!online"
        :data-testid="`${testid}.more`"
        @click="showMore"
      >
        {{ t('together.picker.more') }}
      </UiButton>
    </div>
  </div>
</template>
