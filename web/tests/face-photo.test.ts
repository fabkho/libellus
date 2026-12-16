import { describe, expect, it } from 'vitest'

/**
 * The photo a chapter row's or Section row's face chip draws (utils/facePhoto.ts): her own face takes her own
 * avatar (`avatar.small`) — `memberPhotos.photoOf` refuses her id on purpose — and everyone else the store's,
 * or nothing when neither has it.
 */

import { facePhoto } from '~/utils/facePhoto'

describe('facePhoto', () => {
  const storePhoto = 'ida/photo.jpg'

  it('takes her own photo for her own face, even when the store also has it', () => {
    expect(facePhoto('ada', 'ada', 'avatar-small', storePhoto)).toBe('avatar-small')
  })

  it('takes her own photo for her own face even when the store has nothing', () => {
    expect(facePhoto('ada', 'ada', 'avatar-small', null)).toBe('avatar-small')
  })

  it('takes the store for another member', () => {
    expect(facePhoto('ida', 'ada', 'avatar-small', storePhoto)).toBe(storePhoto)
  })

  it('takes nothing for another member the store has not', () => {
    expect(facePhoto('ida', 'ada', 'avatar-small', null)).toBe(null)
  })

  it('takes the fallback when the face has no id, nothing when neither has it', () => {
    expect(facePhoto(null, 'ada', 'avatar-small', storePhoto)).toBe(storePhoto)
    expect(facePhoto(null, null, 'avatar-small', null)).toBe(null)
  })

  it('takes her own photo even when it is still loading (null)', () => {
    expect(facePhoto('ada', 'ada', null, storePhoto)).toBe(null)
  })
})
