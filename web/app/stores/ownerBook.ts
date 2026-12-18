import { defineStore } from 'pinia'
import {
  createOwnerBook,
  type OwnerBook,
  type OwnerBookPayload,
  type OwnerBookRepository,
  type OwnerBookResult,
} from '~/data/ownerBook'
import { isShelfOwner } from '~/utils/shelfOwner'
import { useSessionStore } from '~/stores/session'

/**
 * The owner's shared-Book editor (data/ownerBook.ts). The build's owner flag
 * decides whether the row and route exist; the database checks every call again.
 * One Book is held while the owner looks up and saves it, and forgotten when the
 * member changes. A late answer for a previous member is never stored.
 */
export const useOwnerBookStore = defineStore('ownerBook', () => {
  const session = useSessionStore()
  const backend = useBackend()
  const config = useRuntimeConfig().public
  const isOwner = computed(() => isShelfOwner(session.member?.id, config.shelfOwnerId))

  let repository: OwnerBookRepository | null = null
  function repo(): OwnerBookRepository | null {
    if (!backend) return null
    repository ??= createOwnerBook(backend, { online: isOnline })
    return repository
  }

  const book = ref<OwnerBook | null>(null)
  const lookingUp = ref(false)
  const saving = ref(false)

  function clear() {
    book.value = null
  }

  async function lookup(isbn: string): Promise<OwnerBookResult<OwnerBook>> {
    if (!isOwner.value) return { data: null, error: 'not_owner' }
    const r = repo()
    if (!r) return { data: null, error: 'unknown' }
    const member = session.member?.id
    book.value = null
    lookingUp.value = true
    try {
      const result = await r.lookup(isbn)
      if (member !== session.member?.id) return { data: null, error: 'unknown' }
      if (result.data) book.value = result.data
      return result
    } finally {
      lookingUp.value = false
    }
  }

  async function save(id: string, payload: OwnerBookPayload): Promise<OwnerBookResult<OwnerBook>> {
    if (!isOwner.value) return { data: null, error: 'not_owner' }
    const r = repo()
    if (!r) return { data: null, error: 'unknown' }
    const member = session.member?.id
    saving.value = true
    try {
      const result = await r.update(id, payload)
      if (member !== session.member?.id) return { data: null, error: 'unknown' }
      if (result.data) book.value = result.data
      return result
    } finally {
      saving.value = false
    }
  }

  watch(() => session.member?.id, (next, before) => {
    if (next !== before) {
      clear()
      lookingUp.value = false
      saving.value = false
    }
  })

  return { isOwner, book, lookingUp, saving, lookup, save, clear }
})
