// A face's photo for the chips a chapter's or Section's row draws (stores/memberPhotos.ts, stores/avatar.ts): her own
// face does not live in the member-photos store — `photoOf` refuses her id on purpose, her avatar is the avatar
// store's (`avatar.small`) — so the row takes the photo from there; everyone else from the store, or nothing.
export function facePhoto(
  faceId: string | null | undefined,
  ownId: string | null | undefined,
  ownPhoto: string | null | undefined,
  fallback: string | null | undefined,
): string | null | undefined {
  return faceId && faceId === ownId ? ownPhoto : fallback
}
