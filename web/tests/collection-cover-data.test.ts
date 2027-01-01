import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { createAuth } from '@/data/auth'
import { createCollections } from '@/data/collections'
import { createCollectionCovers, encodeCollectionCover, type CollectionCoverRaster } from '@/data/collectionCover'
import { signUpMember } from './support/member'
import { authUserExists, newClient, sql } from './support/stack'

/**
 * Collection covers against the local Supabase stack as real members: the
 * private bucket and path policies, upload → set_collection_cover → replace →
 * clear with old objects removed, same-path handling, refusal mapping, and the
 * folder cleanup on Collection and account deletion.
 */

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())

async function coverFile(color: { r: number; g: number; b: number }) {
  const input = await sharp({ create: { width: 600, height: 900, channels: 3, background: color } }).png().toBuffer()
  const raster: CollectionCoverRaster = {
    async encode(type, quality) {
      const image = sharp(input).extract({ left: 0, top: 0, width: 600, height: 900 }).resize(512, 768)
      const out = type === 'image/webp' ? image.webp({ quality: Math.round(quality * 100) }) : image.jpeg({ quality: Math.round(quality * 100) })
      return new Blob([new Uint8Array(await out.toBuffer())], { type })
    },
  }
  return encodeCollectionCover(raster)
}

async function filesIn(memberId: string, collectionId?: string): Promise<string[]> {
  const rows = collectionId
    ? await sql<{ name: string }>(
        `select name from storage.objects where bucket_id = 'collection-covers'
            and (storage.foldername(name))[1] = $1 and (storage.foldername(name))[2] = $2 order by name`,
        [memberId, collectionId],
      )
    : await sql<{ name: string }>(
        `select name from storage.objects where bucket_id = 'collection-covers' and (storage.foldername(name))[1] = $1 order by name`,
        [memberId],
      )
  return rows.map((row) => row.name)
}

describe('Collection covers in the bucket', () => {
  it('uploads, points the Collection at it, downloads, replaces, keeps the same path and clears', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const shelf = (await collections.create('Shelf')).data
    if (!shelf) throw new Error('collection not created')
    expect(shelf.coverPath).toBeNull()
    expect((await collections.get(shelf.id)).data?.coverPath).toBeNull()

    const covers = createCollectionCovers(ida.client)
    const first = await coverFile({ r: 40, g: 90, b: 150 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const saved = await covers.save(shelf.id, first)
    expect(saved.error).toBeNull()
    const path = saved.data?.path
    if (!path) throw new Error('cover not saved')
    expect(path).toMatch(new RegExp(`^${ida.id}/${shelf.id}/[0-9a-f]{32}\\.webp$`))
    expect(await filesIn(ida.id)).toEqual([path])

    const listed = (await collections.list()).data?.[0]
    expect(listed?.coverPath).toBe(path)
    expect(Date.parse(listed?.updatedAt ?? '')).toBeGreaterThan(Date.parse(shelf.createdAt))
    const detail = (await collections.get(shelf.id)).data
    expect(detail?.coverPath).toBe(path)
    expect(Date.parse(detail?.updatedAt ?? '')).toBeGreaterThanOrEqual(Date.parse(shelf.updatedAt))

    const downloaded = await covers.download(path)
    expect(downloaded.error).toBeNull()
    expect(await bytesOf(downloaded.data as Blob)).toEqual(await bytesOf(first.blob))

    // The same file again is the same path; the old object is not deleted.
    const again = await covers.save(shelf.id, first)
    expect(again.error).toBeNull()
    expect(again.data?.path).toBe(path)
    expect(again.data?.previousPath).toBe(path)
    expect(await filesIn(ida.id)).toEqual([path])

    // A new cover is a new path; the old object is deleted after the RPC.
    const second = await coverFile({ r: 180, g: 60, b: 80 })
    const replaced = await covers.save(shelf.id, second)
    expect(replaced.error).toBeNull()
    const path2 = replaced.data?.path
    if (!path2) throw new Error('cover not replaced')
    expect(path2).not.toBe(path)
    expect(replaced.data?.previousPath).toBe(path)
    expect(await filesIn(ida.id)).toEqual([path2])
    expect((await collections.list()).data?.[0]?.coverPath).toBe(path2)

    const removed = await covers.remove(shelf.id)
    expect(removed.error).toBeNull()
    expect(removed.data?.path).toBeNull()
    expect(removed.data?.previousPath).toBe(path2)
    expect(await filesIn(ida.id)).toEqual([])
    expect((await collections.list()).data?.[0]?.coverPath).toBeNull()
  })

  it('refuses bad paths, missing objects, wrong buckets/types and other members, and is never public', async () => {
    const ida = await signUpMember()
    const bea = await signUpMember()
    const collections = createCollections(ida.client)
    const shelf = (await collections.create('Shelf')).data
    if (!shelf) throw new Error('collection not created')

    const invalid = await ida.client.rpc('set_collection_cover', { p_collection: shelf.id, p_path: `${ida.id}/${shelf.id}/not-a-hash.webp` })
    expect(invalid.error?.message).toContain('cover_path_invalid')
    const missing = await ida.client.rpc('set_collection_cover', { p_collection: shelf.id, p_path: `${ida.id}/${shelf.id}/${'f'.repeat(32)}.webp` })
    expect(missing.error?.message).toContain('cover_missing')
    const otherFolder = await ida.client.rpc('set_collection_cover', { p_collection: shelf.id, p_path: `${bea.id}/${shelf.id}/${'f'.repeat(32)}.webp` })
    expect(otherFolder.error?.message).toContain('cover_path_invalid')
    const missingCollection = await ida.client.rpc('set_collection_cover', {
      p_collection: '00000000-0000-4000-8000-000000000099',
      p_path: `${ida.id}/${shelf.id}/${'f'.repeat(32)}.webp`,
    })
    expect(missingCollection.error?.message).toContain('collection_missing')
    const notSignedIn = await newClient().rpc('set_collection_cover', { p_collection: shelf.id, p_path: null })
    expect(notSignedIn.error?.code).toBe('42501')

    const bucket = ida.client.storage.from('collection-covers')
    const png = await sharp({ create: { width: 16, height: 24, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer()
    expect((await bucket.upload(`${ida.id}/${shelf.id}/${'e'.repeat(32)}.png`, new Blob([new Uint8Array(png)], { type: 'image/png' }), { contentType: 'image/png' })).error).not.toBeNull()
    expect(
      (
        await bucket.upload(`${ida.id}/${shelf.id}/${'d'.repeat(32)}.webp`, new Blob([new Uint8Array(512 * 1024 + 1)], { type: 'image/webp' }), {
          contentType: 'image/webp',
        })
      ).error,
    ).not.toBeNull()

    const cover = await coverFile({ r: 20, g: 120, b: 60 })
    const saved = await createCollectionCovers(ida.client).save(shelf.id, cover)
    const path = saved.data?.path
    if (!path) throw new Error('cover not saved')
    await ida.client.rpc('set_private', { p_private: true })

    const beas = bea.client.storage.from('collection-covers')
    expect((await beas.download(path)).error).not.toBeNull()
    expect((await beas.list(ida.id)).data ?? []).toEqual([])
    expect((await beas.upload(path, cover.blob, { contentType: 'image/webp' })).error).not.toBeNull()
    expect((await beas.upload(`${ida.id}/${shelf.id}/${'c'.repeat(32)}.webp`, cover.blob, { contentType: 'image/webp' })).error).not.toBeNull()
    await beas.remove([path])
    expect((await createCollectionCovers(bea.client).download(path)).error).not.toBeNull()
    expect((await bea.client.rpc('set_collection_cover', { p_collection: shelf.id, p_path: path })).error).not.toBeNull()

    const anon = newClient().storage.from('collection-covers')
    expect((await anon.download(path)).error).not.toBeNull()
    expect((await anon.list(ida.id)).data ?? []).toEqual([])
    expect((await anon.upload(`${ida.id}/${shelf.id}/${'a'.repeat(32)}.webp`, cover.blob, { contentType: 'image/webp' })).error).not.toBeNull()
    const publicUrl = anon.getPublicUrl(path).data.publicUrl
    expect((await fetch(publicUrl)).ok).toBe(false)

    expect(await filesIn(ida.id)).toEqual([path])
    await createCollectionCovers(ida.client).remove(shelf.id)
  })

  it('deleting a Collection clears its cover folder', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const shelf = (await collections.create('Shelf')).data
    if (!shelf) throw new Error('collection not created')
    const saved = await createCollectionCovers(ida.client).save(shelf.id, await coverFile({ r: 70, g: 70, b: 140 }))
    expect(saved.error).toBeNull()
    expect(await filesIn(ida.id, shelf.id)).toHaveLength(1)

    expect(await collections.delete(shelf.id)).toEqual({ data: true, error: null })
    expect(await filesIn(ida.id)).toEqual([])
    expect((await collections.get(shelf.id)).data).toBeNull()
  })

  it('deleting the account empties the member cover folder before delete_my_account', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const shelf = (await collections.create('Shelf')).data
    if (!shelf) throw new Error('collection not created')
    expect((await createCollectionCovers(ida.client).save(shelf.id, await coverFile({ r: 150, g: 90, b: 30 }))).error).toBeNull()
    expect(await filesIn(ida.id)).toHaveLength(1)

    expect(await createAuth(ida.client).deleteAccount()).toEqual({ error: null })
    expect(await authUserExists(ida.email)).toBe(false)
    expect(await filesIn(ida.id)).toEqual([])
  })
})
