<script setup lang="ts">
// The book page (D's book-new / book-reading / book-finished): the page host.
// It keeps the route's Book key and `?with=` friend preselection, the document
// title, the back action, the options action and the edition address replacement
// (utils/bookPageKey.ts; one page through a change of edition, though the address
// changes). Everything under the top bar is the shared Book detail body
// (components/book/DetailBody.vue, composables/useBookDetailContent.ts), the same
// content a bottom sheet presents later. See the body for the content and state.
import { computed, ref } from 'vue'
import { bookPageKey, followEdition } from '~/utils/bookPageKey'
import { WITH_PARAM } from '~/utils/buddyPreselect'
import type { BookDetailHost } from '~/composables/useBookDetailContent'

// One page through a change of edition, though the address changes (utils/bookPageKey.ts).
definePageMeta({ layout: 'tabs', screen: 'book', pushed: true, key: bookPageKey })

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const routeKey = computed(() => String(route.params.key))
// The friend a "Potential buddy reads" cover named (`?with=`), passed to the body explicitly.
const withMember = computed(() => route.query[WITH_PARAM])
const title = ref<string | null>(null)
const body = useTemplateRef<BookDetailHost>('body')
const loading = computed(() => body.value?.loading ?? false)
const comicOpening = computed(() => body.value?.comicOpening ?? false)

useHead({ title: () => (title.value ? `${title.value} · ${t('app.name')}` : t('app.name')) })

/** The entry now has another Book (#41): the page, showing it already, takes its address in place of the old one. */
function replaceKey(next: string) {
  followEdition(routeKey.value, next)
  void router.replace(`/book/${next}`)
}

function back() {
  // Back to where the member came from, with its scroll; a page opened from a
  // link has nowhere to go back to, so it goes to the Library.
  if (window.history.state?.back) router.back()
  else void navigateTo('/library')
}
</script>

<template>
  <div
    class="relative min-h-dvh"
    :aria-busy="loading || comicOpening || undefined"
    :inert="comicOpening || undefined"
  >
    <UiTopBar
      :back-label="t('book.back')"
      back-testid="book.back"
      @back="back"
    >
      <template
        v-if="body?.hasBook"
        #trailing
      >
        <UiRoundButton
          icon="more"
          :label="t('book.options')"
          data-testid="book.options"
          @click="body?.openOptions()"
        />
      </template>
    </UiTopBar>
    <BookDetailBody
      ref="body"
      :page-key="routeKey"
      :with-member="withMember"
      frame="page"
      @replace-key="replaceKey"
      @title-change="title = $event"
      @removed="back"
    />
  </div>
</template>
