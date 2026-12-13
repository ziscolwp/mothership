import { describe, expect, it } from 'vitest'
import { parseClaudeUsage } from '../src/main/claudeUsage'

const now = new Date(2026, 11, 30, 22, 30).getTime()
const stamp = (date: Date) => date.getTime() / 1000
const week = 'Current week (all models)'
const quota = (line: string) => parseClaudeUsage(line, now)

describe('read only the plan windows on the Claude usage screen', () => {
  it('reads ANSI cursor spacing, local midnight, and rollover into the new year', () => {
    const result = quota('Current session\r\n 7% used\r\nResets 12am\n' +
      '\x1b[32mCurrent\x1b[1Cweek (all models)\x1b[0m\r\n █████ 42%used\r\n' +
      'Resets Jan 3 at 8:30am (Asia/Calcutta) · day 3 of 7\nCurrent week (Fable)\n88% used')
    expect(result).toEqual({
      usage: { usedPercent:42, resetsAt: Date.parse('2027-01-03T08:30:00+05:30')/1000, observedAt:now },
      fiveHour: { usedPercent:7, resetsAt:stamp(new Date(2026,11,31)), observedAt:now }
    })
  })

  it('allows a weekly-only report and ignores model-specific blocks and other usage', () => {
    const reset = 'Resets Dec 31 at 12:30pm'
    expect(quota(week + '0% used\n'+reset).usage).toEqual({
      usedPercent:0, resetsAt:stamp(new Date(2026,11,31,12,30)), observedAt:now
    })
    expect(quota(week + ' 100% used ' + reset).usage?.usedPercent).toBe(100)
    for (const message of ['Current week (Sonnet) 50% used ', week+' 123% used ',
      week+' 23% left ', week+' Current week (Fable) 48% used ', week+' 1% used Current week (Fable) 52% used ']) {
      expect(quota(message+reset)).toEqual({})
    }
  })

  it('rejects incomplete, expired, or out-of-window numbers and dates', () => {
    for (const reset of ['Resets', 'Resets Jan 10 at 1pm', 'Resets Dec 29 at 12am',
      'Resets Jan 2 at 14pm', 'Resets Jan 2 at 1:72am', 'Resets Jan 2 at 1am (Invalid/Timezone)']) {
      expect(quota(week+' 23% used '+reset)).toEqual({})
    }
    expect(quota('Current session 85% used Resets 2pm')).toEqual({})
    expect(quota('Trust this directory?')).toEqual({})
  })
})
