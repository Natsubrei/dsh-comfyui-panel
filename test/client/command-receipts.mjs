/**
 * Command receipts: unaccepted receipts are resent on a later successful poll,
 * and a receipt the Host accepted is never sent again.
 */
import assert from 'node:assert/strict'
import { mod } from './harness.mjs'

// A receipt whose POST failed after the immediate retries must be resent on a
// later successful poll, because a claimed command is never delivered again.
// Resending must not run the command, and accepted receipts are not resent.
{
  const { flushCommandReceipts, unacceptedReceipts } = mod.__ops
  const ttl = 5 * 60_000
  const cache = new Map()
  cache.set('done', { at: 1000, payload: { id: 'done', ok: true }, accepted: true })
  cache.set('lost-b', { at: 1002, payload: { id: 'lost-b', ok: true }, accepted: false })
  cache.set('lost-a', { at: 1001, payload: { id: 'lost-a', ok: false }, accepted: false })
  cache.set('expired', { at: 1000 - ttl - 1, payload: { id: 'expired', ok: true }, accepted: false })
  assert.deepEqual(
    unacceptedReceipts(cache, 1000, ttl).map(payload => payload.id),
    ['lost-a', 'lost-b'],
    'only unaccepted, unexpired receipts are pending, oldest first',
  )
  assert.equal(cache.has('expired'), false, 'an expired receipt is dropped')

  const posted = []
  let reachable = false
  const post = async payload => {
    posted.push(payload.id)
    return reachable
  }
  assert.equal(await flushCommandReceipts(cache, post, 1000, ttl), 0, 'a failed resend keeps the receipt pending')
  assert.deepEqual(posted, ['lost-a', 'lost-b'], 'accepted receipts are not resent')
  assert.equal(cache.get('lost-a').accepted, false)

  reachable = true
  posted.length = 0
  assert.equal(await flushCommandReceipts(cache, post, 1000, ttl), 2, 'the next successful poll resends pending receipts')
  assert.deepEqual(posted, ['lost-a', 'lost-b'])
  assert.equal(cache.get('lost-a').accepted, true)
  assert.equal(cache.get('lost-b').accepted, true)

  posted.length = 0
  assert.equal(await flushCommandReceipts(cache, post, 1000, ttl), 0)
  assert.deepEqual(posted, [], 'a receipt the Host accepted is not sent again')

  const throwing = new Map([['x', { at: 1000, payload: { id: 'x' }, accepted: false }]])
  assert.equal(await flushCommandReceipts(throwing, async () => { throw new Error('offline') }, 1000, ttl), 0)
  assert.equal(throwing.get('x').accepted, false, 'a thrown POST leaves the receipt pending')
}
