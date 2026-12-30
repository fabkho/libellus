<script setup lang="ts">
// The back face of the book page's tilted cover: the Book's back as the member shelf
// draws it (Regal's `drawBack`, flat in the Book's one shelf colour, with its genre,
// praise quotes, blurb, imprint and real EAN-13 barcode). Decorative at the hero size
// (140 px wide): the full blurb is in About below, and an sr-only summary names the
// back for screen readers (the book page renders that summary outside the flip control,
// associated with it through aria-describedby while the back is showing).
//
// The renderer is a tiny chunk of its own (`regal-face`, regal.config.ts) imported on
// the first flip, never on page mount. Until it arrives, without Regal in the build, or
// when its chunk cannot be fetched offline, a DOM fallback prints the same title, author,
// praise quotes, blurb, genre, imprint and ISBN on the shelf colour, so a flip is never
// blank; the fallback is hidden from assistive technology because the summary already says it.
import type { Book } from '~/data/books'
import { genreLabel } from '~/data/enrich/genres'
import { useGenresStore } from '~/stores/genres'
import { bookColour } from '~/utils/bookColour'
import { backFaceFields } from '~/utils/backFace'

type DrawBack = (input: Record<string, unknown>) => HTMLCanvasElement | null

const props = defineProps<{ book: Book | null; description?: string | null; flipped?: boolean }>()

const { t } = useI18n()
const appConfig = useAppConfig()
const genres = useGenresStore()
const host = useTemplateRef<HTMLElement>('host')
const canvasHost = useTemplateRef<HTMLElement>('canvasHost')

const rgb = (hex: string): [number, number, number] => {
  const match = /^#?([\da-f]{6})$/i.exec(hex.trim())
  if (!match) return [0, 0, 0]
  const full = match[1]
  if (!full) return [0, 0, 0]
  return [0, 2, 4].map(index => parseInt(full.slice(index, index + 2), 16)) as [number, number, number]
}

const genre = computed(() => genreLabel(genres.lookup(props.book?.id ?? '')?.[0] ?? null) || null)
const fields = computed(() => {
  const book = props.book
  if (!book) return null
  return backFaceFields(book, { description: props.description, genre: genre.value })
})
const colour = computed(() => (props.book ? bookColour(props.book) : null))
const hostStyle = computed(() => (colour.value ? { backgroundColor: colour.value.colour, color: colour.value.ink } : undefined))

/**
 * Every field fed to the renderer, one key (issue: stale back after title/author/colour
 * upgrade on the same Book id): watch this instead of a hand-picked list.
 */
const inputKey = computed(() =>
  JSON.stringify([
    props.book?.id ?? null,
    props.book?.title ?? null,
    props.book?.authors?.[0] ?? null,
    props.book?.coverUrl ?? null,
    props.book?.coverColors?.dominant ?? null,
    props.book?.coverColors?.secondary ?? null,
    props.book?.coverThumbhash ?? null,
    props.book?.publisher ?? null,
    props.book?.isbn13 ?? null,
    props.book?.isbn10 ?? null,
    props.description !== undefined ? props.description : props.book?.description ?? null,
    genre.value,
  ]),
)

/** Pixel ratio for Regal's `resolution` (capped at 2; a build of Regal that has not got it ignores the field). */
const resolution = () => {
  if (typeof window === 'undefined') return 1
  return Math.min(2, Math.max(1, window.devicePixelRatio || 1))
}

let ticket = 0
let renderer: DrawBack | null = null
let loaded = false
const painted = ref(false)

function clearCanvas() {
  canvasHost.value?.replaceChildren()
  painted.value = false
}

async function paint() {
  const book = props.book
  const mine = ++ticket
  const currentFields = fields.value
  const currentColour = colour.value
  if (!book || !currentFields || !currentColour || !host.value || !canvasHost.value) {
    clearCanvas()
    return
  }
  // Nothing of Regal is fetched before the first flip; the DOM fallback stands meanwhile.
  // A build without Regal (appConfig.regal false) never imports the stub renderer.
  if (!loaded && !props.flipped) return
  if (!loaded && appConfig.regal !== true) return
  if (!loaded) {
    try {
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- @ts-expect-error would fail when Regal resolves
      // @ts-ignore -- optional Regal layer module; without Regal `appConfig.regal` is false (regal.config.ts)
      const module = await import('#layers/regal/app/utils/covers/bookFaces')
      renderer = module.drawBack as unknown as DrawBack
      loaded = true
    } catch {
      // Offline before the chunk was fetched, or a failed chunk: the DOM fallback stays.
      return
    }
  }
  if (mine !== ticket || !host.value || !canvasHost.value || props.book?.id !== book.id || !renderer) return
  const ink = rgb(currentColour.ink)
  let canvas: HTMLCanvasElement | null
  try {
    canvas = renderer({
      book: {
        id: book.id,
        title: currentFields.title,
        seriesTitle: null,
        author: currentFields.author,
        isbn13: currentFields.isbn13,
      },
      thickness: 0.5,
      height: 3,
      depth: 2,
      palette: { background: rgb(currentColour.colour), text: ink, accent: ink },
      seed: 0,
      description: currentFields.description,
      quotes: currentFields.quotes,
      genre: currentFields.genre,
      publisher: currentFields.publisher,
      flat: true,
      resolution: resolution(),
    })
  } catch {
    canvas = null
  }
  if (mine !== ticket) return
  if (!canvas) {
    clearCanvas()
    return
  }
  canvasHost.value.replaceChildren(canvas)
  painted.value = true
}

// Only flip in (or repaint an unpainted back): unflipping hides the face and must not draw it again.
watch(
  [inputKey, () => Boolean(props.flipped), () => props.book?.id],
  () => {
    if (!props.flipped && painted.value) return
    void paint()
  },
  { immediate: true, flush: 'post' },
)

onBeforeUnmount(() => {
  ticket++
  clearCanvas()
})
</script>

<template>
  <div
    ref="host"
    class="back-cover relative h-full w-full overflow-hidden rounded-cover-lg"
    :style="hostStyle"
  >
    <div
      v-if="fields && !painted"
      class="back-cover__fallback"
      data-testid="book.backFallback"
      aria-hidden="true"
    >
      <p class="back-cover__title">
        {{ fields.title }}
      </p>
      <p
        v-if="fields.author"
        class="back-cover__author"
      >
        {{ fields.author }}
      </p>
      <p
        v-for="quote in fields.quotes"
        :key="`${quote.source}:${quote.text}`"
        class="back-cover__quote"
      >
        {{ t('book.backQuote', { text: quote.text, source: quote.source }) }}
      </p>
      <p
        v-if="fields.description"
        class="back-cover__blurb"
      >
        {{ fields.description }}
      </p>
      <p
        v-if="fields.genre"
        class="back-cover__genre"
      >
        {{ fields.genre }}
      </p>
      <p
        v-if="fields.publisher"
        class="back-cover__publisher"
      >
        {{ fields.publisher }}
      </p>
      <p
        v-if="fields.isbn13"
        class="back-cover__isbn"
      >
        {{ t('book.backSummaryIsbn', { isbn: fields.isbn13 }) }}
      </p>
    </div>
    <div
      ref="canvasHost"
      class="absolute inset-0"
      :class="painted ? '' : 'hidden'"
    />
  </div>
</template>

<style scoped>
.back-cover {
  container-type: inline-size;
}

.back-cover :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
}

.back-cover__fallback {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xxs);
  padding: var(--spacing-sm);
  overflow: hidden;
  text-align: left;
}

.back-cover__title {
  font-family: var(--font-serif, Georgia, serif);
  font-size: 5.7cqi;
  font-weight: 700;
  line-height: 1.15;
}

.back-cover__author,
.back-cover__quote,
.back-cover__blurb {
  font-size: 4.3cqi;
  line-height: 1.25;
}

.back-cover__quote {
  font-style: italic;
}

.back-cover__blurb {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: pre-line;
}

.back-cover__genre,
.back-cover__publisher,
.back-cover__isbn {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 3.6cqi;
  letter-spacing: 0.04em;
  line-height: 1.2;
  text-transform: uppercase;
}
</style>
