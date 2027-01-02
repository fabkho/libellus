<script setup lang="ts">
// What she can do about a member (social v1, U3; People's ⋯ and a member's profile): Unfollow if she follows, Remove as follower if the member follows her, Block in danger colour (asks first, `blockConfirm`); the member isn't told, Unfollow and Remove act at once through stores/social.ts (which rereads her lists), and offline rows say Offline and wait.
// API: `v-model:open` (closes after an action or its close button), `member` (MemberCard; null shows nothing), `following`, `follower`, `@changed` (action: 'unfollow' | 'remove' | 'block', after DB acceptance). Rows from `memberActions` (utils/people.ts). Test ids: `memberSheet` (.close, .unfollow, .remove, .block, .error), `blockConfirm` (.confirm, .cancel).
import type { MemberCard } from '~/data/socialShapes'
import { useSocialStore } from '~/stores/social'
import { memberActions, type MemberAction } from '~/utils/people'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ member: MemberCard | null; following: boolean; follower: boolean }>()
const emit = defineEmits<{ changed: [action: MemberAction] }>()

const { t } = useI18n()
const social = useSocialStore()
const online = useOnline()

const name = computed(() => props.member?.name?.trim() || t('member.someone'))
const actions = computed(() => memberActions({ following: props.following, follower: props.follower }))
const confirming = ref(false)
const working = ref(false)
const failed = ref(false)

watch(open, (isOpen) => {
  if (isOpen) {
    failed.value = false
    social.clearError('follow')
  } else confirming.value = false
})

const disabled = computed(() => !online.value || working.value)

/** Runs one action; true when the database accepted it (the sheet then closes). */
async function run(action: MemberAction): Promise<boolean> {
  const id = props.member?.id
  if (!id || disabled.value) return false
  working.value = true
  failed.value = false
  const result = await (action === 'unfollow' ? social.unfollow(id) : action === 'remove' ? social.removeFollower(id) : social.block(id)).finally(
    () => (working.value = false),
  )
  if (result.error) {
    failed.value = result.error !== 'offline'
    return false
  }
  open.value = false
  emit('changed', action)
  return true
}
</script>

<template>
  <UiSheet
    v-model:open="open"
    :title="name"
    header-mode="fixed"
    header-layout="title"
    testid="memberSheet"
  >
    <div class="flex flex-col gap-sm pt-xs pb-lg">
      <UiRowGroup>
        <UiRow
          v-if="actions.includes('unfollow')"
          as="button"
          icon="minus"
          :label="t('people.unfollow')"
          :disabled="disabled"
          class="disabled:opacity-50"
          data-testid="memberSheet.unfollow"
          @click="run('unfollow')"
        >
          <span
            v-if="!online"
            class="text-ink-muted"
          >{{ t('common.offline') }}</span>
        </UiRow>
        <UiRow
          v-if="actions.includes('remove')"
          as="button"
          icon="close"
          :label="t('people.remove')"
          :disabled="disabled"
          class="disabled:opacity-50"
          data-testid="memberSheet.remove"
          @click="run('remove')"
        >
          <span
            v-if="!online"
            class="text-ink-muted"
          >{{ t('common.offline') }}</span>
        </UiRow>
        <UiRow
          as="button"
          icon="slash"
          tone="danger"
          :label="t('people.block')"
          :disabled="disabled"
          class="disabled:opacity-50"
          data-testid="memberSheet.block"
          @click="((failed = false), (confirming = true))"
        >
          <span
            v-if="!online"
            class="text-ink-muted"
          >{{ t('common.offline') }}</span>
        </UiRow>
      </UiRowGroup>
      <p class="px-xs text-footnote text-ink-faint">
        {{ t('people.sheetNote', { name }) }}
      </p>
      <p
        v-if="failed && !confirming"
        class="px-xs text-footnote text-error"
        role="alert"
        data-testid="memberSheet.error"
      >
        {{ t('people.error') }}
      </p>
    </div>
  </UiSheet>

  <UiConfirm
    v-model:open="confirming"
    :title="t('people.blockTitle', { name })"
    :text="t('people.blockText')"
    :action="t('people.blockConfirm')"
    :busy="working"
    :offline="!online"
    :error="failed ? t('people.error') : null"
    testid="blockConfirm"
    @confirm="run('block')"
  />
</template>
