import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { buildBoard } from '../src/board.ts'
import { startLiveBoard } from '../src/server.ts'
import type { Event } from '../src/types.ts'

const events = JSON.parse(readFileSync(new URL('./fixtures/events.json', import.meta.url), 'utf8')) as Event[]

/** Reads SSE frames until `count` "board" events have arrived. */
async function readBoards(url: string, count: number, onConnected?: () => void): Promise<unknown[]> {
  const ctrl = new AbortController()
  const res = await fetch(url, { signal: ctrl.signal })
  assert.equal(res.headers.get('content-type'), 'text/event-stream')
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  const boards: unknown[] = []
  let buf = ''
  let connected = false
  while (boards.length < count) {
    const { value, done } = await reader.read()
    if (done) break
    buf += value
    let i
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, i)
      buf = buf.slice(i + 2)
      if (!connected && frame.startsWith(': connected')) {
        connected = true
        onConnected?.()
      }
      if (frame.startsWith('event: board\n')) boards.push(JSON.parse(frame.slice(frame.indexOf('data: ') + 6)))
    }
  }
  ctrl.abort()
  return boards
}

test('the live board serves the page, sends the latest board at once, then pushes refreshes', async () => {
  let loads = 0
  let fail = false
  const live = startLiveBoard({
    title: 'test <board>',
    intervalMs: 3_600_000,
    load: async () => {
      loads++
      if (fail) throw new Error('upstream down')
      return { rows: buildBoard(events), quota: { remaining: 100 - loads } }
    },
  })
  await live.refresh()
  await new Promise<void>((r) => live.server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(live.server.address() as AddressInfo).port}`
  try {
    const page = await fetch(`${base}/`)
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /<title>test &#60;board&#62;<\/title>/) // the title is escaped
    assert.match(html, /no bet placement, no betting advice/)

    assert.equal((await fetch(`${base}/healthz`)).status, 200)
    assert.equal((await fetch(`${base}/nope`)).status, 404)
    assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 405)

    // First board on connect; then a failed refresh keeps the rows and adds the error.
    const boards = (await readBoards(`${base}/events`, 2, () => {
      fail = true
      void live.refresh()
    })) as { rows: unknown[]; quota?: { remaining: number }; error?: string }[]
    assert.equal(boards[0]!.rows.length, 4)
    assert.equal(boards[0]!.quota?.remaining, 99)
    assert.equal(boards[0]!.error, undefined)
    assert.equal(boards[1]!.rows.length, 4)
    assert.equal(boards[1]!.error, 'upstream down')
    assert.equal(loads, 2)
  } finally {
    await live.close()
  }
})
