<script setup lang="ts">
// An ebook file that waits for the member (issue #131, *Unlinked ebooks*): its
// own cover (from the file, shown whole whatever its shape), its title and
// author as the file says them (cleaned of a download's leftovers: "(2005)(1)"),
// the file's name in mono, and why it waits: several of her Books could be it
// (Choose book opens them in a sheet), or none is in her Library yet (Find book
// opens search with the title and author typed in; the Book she picks or adds
// is linked to the file). Ignore deletes the copy and never offers the file again.
// `copy`: the file is another copy of a Book that has an ebook already (the
// page lists these apart, quietly): *Another copy of a linked book*, with
// Replace (the copy-sheet's question, which says what goes) and Keep current
// (this file is ignored).
import type { LocalFile } from '~/stores/ebooks'
import { isComicFile, useEbooksStore } from '~/stores/ebooks'
import { fileAuthors, fileTitle } from '~/data/ebooks/match'
import { comicFormatKeys, isComicLocalFormat } from '~/data/reader/comicFormat'

const props = defineProps<{ record: LocalFile; copy?: boolean }>()

const { t } = useI18n()
const ebooks = useEbooksStore()
const comic = computed(() => (isComicFile(props.record) ? props.record : null))
const candidates = computed(() => ebooks.candidatesOf(props.record).length)
const comicKeys = computed(() => (comic.value && isComicLocalFormat(comic.value.format) ? comicFormatKeys(comic.value.format) : null))
const title = computed(() => comic.value ? comic.value.metadata.title || t(comicKeys.value?.untitled ?? 'ebooks.pdfUntitled') : fileTitle(props.record.metadata) || t('ebooks.untitled'))
const authors = computed(() => comic.value ? [...(comic.value.metadata.writers ?? []), ...(comic.value.metadata.creators ?? [])] : fileAuthors(props.record.metadata))
const fileName = computed(() => (comic.value ? t(comicKeys.value?.name ?? 'ebooks.pdfName') : props.record.name))
</script>

<template>
  <li
    class="flex gap-inset py-sm"
    :data-testid="copy ? 'ebooks.copy' : 'ebooks.waiting'"
  >
    <UiCover
      decorative
      :title="title"
      :authors="authors"
      :src="ebooks.coverOf(record)"
      size="sm"
      whole
    />
    <div class="flex min-w-0 flex-1 flex-col gap-xxs">
      <span
        class="book-title title-wrap text-body-large"
        :class="copy && 'text-ink-muted'"
        data-testid="ebooks.waitingTitle"
      >{{ title }}</span>
      <span
        v-if="authors.length"
        class="truncate text-caption text-ink-muted"
      >{{ formatAuthors(authors, t('common.etAl')) }}</span>
      <span
        class="figures truncate text-meta text-ink-faint"
        data-testid="ebooks.waitingFile"
      >{{ fileName }}</span>
      <span
        class="text-meta text-ink-faint"
        data-testid="ebooks.waitingWhy"
      >{{
        copy ? t('ebooks.copyWhy') : candidates ? t('ebooks.couldBe', { count: candidates }, candidates) : t('ebooks.noMatch')
      }}</span>
      <div class="-ml-sm mt-xs flex flex-wrap items-center gap-xs">
        <template v-if="copy">
          <UiButton
            tone="plain"
            size="sm"
            data-testid="ebooks.copyReplace"
            @click="ebooks.askCopy(record)"
          >
            {{ t('ebooks.replace') }}
          </UiButton>
          <UiButton
            tone="plain"
            size="sm"
            data-testid="ebooks.copyKeep"
            @click="ebooks.ignore(record)"
          >
            {{ t('ebooks.keep') }}
          </UiButton>
        </template>
        <template v-else>
          <UiButton
            v-if="candidates"
            tone="quiet"
            size="sm"
            data-testid="ebooks.choose"
            @click="ebooks.choose(record)"
          >
            {{ t('ebooks.choose') }}
          </UiButton>
          <UiButton
            :tone="candidates ? 'plain' : 'quiet'"
            size="sm"
            data-testid="ebooks.find"
            @click="ebooks.find(record)"
          >
            {{ t('ebooks.find') }}
          </UiButton>
          <UiButton
            tone="plain"
            size="sm"
            data-testid="ebooks.ignore"
            @click="ebooks.ignore(record)"
          >
            {{ t('ebooks.ignore') }}
          </UiButton>
        </template>
      </div>
    </div>
  </li>
</template>
