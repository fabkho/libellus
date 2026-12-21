/**
 * CSP violation reports (app/utils/csp.ts, `Reporting-Endpoints` and `report-uri`).
 *
 * Production's endpoint is absolute (`https://betterreads.de/csp-report`), so a browser that loads
 * the flows' build and reports a violation sends it to production unless the harness answers it.
 * The flows' `noLiveApis` fixture stubs every such request with 204 before its strict unrecorded-host
 * guard; this predicate is the one place that decides what counts as a report address.
 */
export const isCspReport = (url: URL) => /^https?:$/.test(url.protocol) && /\/csp-report\/?$/.test(url.pathname)

/** The empty 204 the harness answers a report with: accepted, nothing stored, nothing sent anywhere. */
export const CSP_REPORT_ANSWER = {
  status: 204,
  headers: { 'access-control-allow-origin': '*' },
} as const
