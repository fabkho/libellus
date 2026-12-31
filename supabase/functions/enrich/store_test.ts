/**
 * The store's claim-token RPC choice: a claimed Book's failure goes through the token-fenced RPC;
 * a legacy worker without a token keeps the legacy path.
 */
import { assertEquals } from '@std/assert'
import { createSupabaseStore } from './store.ts'

Deno.test('store.failed: a claim token uses enrich_failed_with_token, otherwise legacy enrich_failed', async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const supabase = {
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args })
      return Promise.resolve({ data: null, error: null })
    },
  } as unknown as Parameters<typeof createSupabaseStore>[0]
  const store = createSupabaseStore(supabase)

  await store.failed('book-1', 'source_unavailable', '00000000-0000-4000-8000-0000000000a1')
  await store.failed('book-1', 'source_unavailable')

  assertEquals(calls, [
    {
      name: 'enrich_failed_with_token',
      args: {
        p_book: 'book-1',
        p_error: 'source_unavailable',
        p_claim_token: '00000000-0000-4000-8000-0000000000a1',
      },
    },
    { name: 'enrich_failed', args: { p_book: 'book-1', p_error: 'source_unavailable' } },
  ])
})
