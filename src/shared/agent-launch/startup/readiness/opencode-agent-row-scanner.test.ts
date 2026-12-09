import { describe, expect, it } from 'vitest'
import {
  createOpenCodeAgentRowScanner,
  OPENCODE_AGENT_ROW_GRACE_MS,
  OPENCODE_PROVIDER_HOLD_MS
} from './opencode-agent-row-scanner'

// Shapes recorded from OpenCode 2.4.2 and 2.5.0 (120x40): the box's ╹ corner on row 25, its agent row on 24.
const BOOT = '\x1b[?1049h\x1b[?2004h'
const frame = (body: string): string => `\x1b[?2026h${body}\x1b[?25h\x1b[?2026l`
const CORNER = '\x1b[25;24H╹▀▀▀▀'
const DEFAULT_ROW = '\x1b[24;27HBuild\x1b[24;33H·\x1b[24;35HNo provider selected'
const DEFAULT_SWAP = '\x1b[24;35HBig Pickle\x1b[24;46HOpenCode'
const MODEL_SWAP = '\x1b[24;35HQwen3.8 27B\x1b[24;47Hsinc'

describe('createOpenCodeAgentRowScanner', () => {
  it('holds an OpenCode 2 row for a bounded time, even past a model swap', () => {
    const scanner = createOpenCodeAgentRowScanner()
    expect(scanner.observe(BOOT + frame(CORNER))).toEqual({
      ready: false,
      readyAfterMs: OPENCODE_AGENT_ROW_GRACE_MS
    })
    // The first row withdraws the box grace, so a grace that already ran out cannot ready the default row.
    expect(scanner.observe(frame(DEFAULT_ROW))).toEqual({ ready: false, readyAfterMs: null })
    // A built-in default and the configured model look alike: only the hold readies the row.
    for (const body of [DEFAULT_ROW, DEFAULT_SWAP, MODEL_SWAP]) {
      expect(scanner.observe(frame(body))).toEqual({
        ready: false,
        readyAfterMs: OPENCODE_PROVIDER_HOLD_MS
      })
    }
  })

  it('keeps OpenCode 1 ready at its row, painted before the corner in one frame', () => {
    const scanner = createOpenCodeAgentRowScanner()
    expect(scanner.observe(BOOT + frame(DEFAULT_ROW + CORNER))).toEqual({
      ready: true,
      readyAfterMs: null
    })
  })
})
