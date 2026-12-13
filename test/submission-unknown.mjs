/**
 * Submission-unknown helpers: lost /prompt responses must not resubmit.
 */
import assert from 'node:assert/strict'
import { findSessionPromptsInQueue, submissionUnknownBody } from '../execution.js'

{
  const body = submissionUnknownBody('sub-1', { sessionId: 's1' })
  assert.equal(body.status, 'submission_unknown')
  assert.equal(body.submissionId, 'sub-1')
  assert.equal(body.retryable, false)
  assert.equal(body.sessionId, 's1')
}

{
  const empty = findSessionPromptsInQueue({ queue_running: [], queue_pending: [] }, 's1')
  assert.deepEqual(empty, [])
  const data = {
    queue_running: [[1, 'run-1', {}, { dsh_session_id: 's1' }, []]],
    queue_pending: [
      [2, 'pend-other', {}, { dsh_session_id: 'other' }, []],
      [3, 'pend-1', {}, { dsh_session_id: 's1' }, []],
    ],
  }
  assert.deepEqual(findSessionPromptsInQueue(data, 's1'), ['run-1', 'pend-1'])
  assert.deepEqual(findSessionPromptsInQueue(data, 'missing'), [])
  assert.deepEqual(findSessionPromptsInQueue(null, 's1'), [])
}

console.log('submission unknown helpers test passed')
