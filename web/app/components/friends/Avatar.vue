<script setup lang="ts">
// Member avatar from MemberCard (data/socialShapes.ts): initials in the ring (card without a name: first letter of "A reader"), photo over them once present.
// One place drawing another member's avatar (feed rows, batch fan, People, member page); drawing only like UiAvatar; surrounding link/button carries the label.
import type { MemberCard } from '~/data/socialShapes'
import { useMemberPhotosStore } from '~/stores/memberPhotos'

// `large`: the 512 px file, for a hero; rows take the 128 px one. `single`: one initial, the first letter of her
// name (the small avatars on a cover, CircleAvatars: two letters do not fit in a disc that small).
const props = withDefaults(defineProps<{ card: MemberCard; size?: 'small' | 'large'; single?: boolean }>(), { size: 'small', single: false })
const photos = useMemberPhotosStore()
const photo = computed(() => photos.photoOf(props.card, props.size))

const { t } = useI18n()
const initials = computed(() => {
  const all = props.card.name?.trim() ? initialsOf('', props.card.name) : ([...t('member.someone')][0] ?? '?').toLocaleUpperCase()
  return props.single ? ([...all][0] ?? all) : all
})
</script>

<template>
  <!-- `data-member-avatar`: the avatar that flies into her page's hero (plugins/author-transition.client.ts). -->
  <UiAvatar
    :initials="initials"
    :photo="photo"
    data-member-avatar
  />
</template>
