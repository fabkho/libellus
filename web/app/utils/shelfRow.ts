/**
 * How many of the newest Books a shelf row holds: the Profile's own row and a year in review (profile/Shelf.vue,
 * ShelfRow.vue), the reading page's, and a member's row on her profile, where it is the first page of her finished
 * history (`member_finished`'s hundred, `SHELF_PAGE`, data/social.ts). More than that, and Show all opens the rest
 * (the full-screen Stack, and what is warmed for the row: useShelfPreload). 100 since #623, as the owner asked: the
 * row and the first page of the Stack are the same hundred, so the two agree before anything is paged.
 *
 * The warm-up asks Regal for this many Books (`preloadRegal`): it lays all of them out (`layoutRow`, twenty more poses
 * than at 80) but draws ahead only the Spines at rest, so the extra twenty cost layout arithmetic and no covers.
 */
export const SHELF_ROW_LIMIT = 100
