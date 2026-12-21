import { describe, expect, it } from 'vitest'
import { isCspReport } from '../e2e/reporting'

/**
 * What the flows' noLiveApis fixture answers locally instead of failing: CSP violation reports,
 * including production's absolute Reporting-Endpoints address. Everything else on a remote host
 * stays the strict guard's.
 */
describe('the CSP reporting endpoint', () => {
  it('is production’s absolute address and the app’s relative report-uri', () => {
    expect(isCspReport(new URL('https://betterreads.de/csp-report'))).toBe(true)
    expect(isCspReport(new URL('https://betterreads.de/csp-report/'))).toBe(true)
    expect(isCspReport(new URL('http://localhost:4327/csp-report'))).toBe(true)
  })

  it('is not another path or another scheme', () => {
    expect(isCspReport(new URL('https://betterreads.de/csp-report/extra'))).toBe(false)
    expect(isCspReport(new URL('https://betterreads.de/rest/v1/accounts'))).toBe(false)
    expect(isCspReport(new URL('https://betterreads.de/report'))).toBe(false)
    expect(isCspReport(new URL('ws://betterreads.de/csp-report'))).toBe(false)
  })
})
