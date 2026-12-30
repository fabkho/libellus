/**
 * WebKit's uncaught error for a read it refused itself, and which refusals are this app's own
 * (`noPageErrors` in e2e/fixtures.ts). Its wording ("Fetch API cannot load <url> due to access
 * control checks.") looks like CORS but is not: WebKit labels every synchronously failed request that
 * way; here these are the app's own reads still in flight when the document went (navigation, reload,
 * close) or cut off by the flow (`setOffline`, `route.abort`). Promises caught; Playwright still reports a pageerror, but nothing a member sees is broken.
 *
 * Excused only as narrowly as true: exact wording and an address of this app itself — build origin
 * `e2e/serve.mjs` serves and local stack it reads (runs 39476741420/39480808919: localhost:4327,
 * 127.0.0.1:55321, `/auth/v1/health`, `/rest/v1/library_entries`, `import_jobs`, `accounts`, `reading_sessions`); other hosts and wordings never excused.
 * Timing is not part of the decision: WebKit refuses at navigation/reload/close/offline toggle/abort (`isRefusalOfTheLeavingPage`'s 2 s window missed run 39480808919).
 * Framework-free: tests/refused-read.test.ts proves both sides in Node.
 */

/** WebKit's refusal, verbatim: the whole line is these words around the address it refused. */
const REFUSED = /^Fetch API cannot load (\S+) due to access control checks\.$/

/**
 * The address WebKit refused in `text`, or null when it is not that refusal at all. `text` is a page error's
 * message, or its stack: WebKit's error arrives with the wording split oddly in two (Playwright keeps the
 * driver's `name: message` split, so `name` is "Fetch API cannot load http" and `message` starts with
 * "//localhost…"), and only the stack's first line holds it whole. Only the first line is read, so a thrown
 * error's own "Error: …" line and any later line of a stack can never be taken for it.
 */
export function refusedRead(text: string): URL | null {
  const address = REFUSED.exec(text.split('\n', 1)[0] ?? '')?.[1]
  if (!address) return null
  try {
    return new URL(address)
  } catch {
    return null
  }
}

/** The app the flows run on and the local stack it reads, and nothing else: never another host, in CI or on a laptop. */
export const isLocalAddress = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)

/**
 * Whether `text` is WebKit refusing a read of this app's own: the wording exactly, and an address whose origin
 * is one of `own` — the app the flows are served (`baseURL`) and the stack it reads (`stack.url`, e2e/fixtures.ts).
 * Every other host and every other message is a failure the flow must report.
 */
export function isOwnRefusal(text: string, own: readonly string[]): boolean {
  const refused = refusedRead(text)
  return refused !== null && own.includes(refused.origin)
}
