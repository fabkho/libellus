/**
 * Lazy entry for the comic reading surface (I1/B1). The async chunk is named `comic-shared` (B1's group
 * naming) and carries the U1 component and its scoped CSS, so the route/store never statically pulls
 * PDF.js or the surface into the app shell.
 */
import ComicReader from './ComicReader.vue'
import ImageSetSheet from '../book/ImageSetSheet.vue'

export { ComicReader, ImageSetSheet }
export default ComicReader
