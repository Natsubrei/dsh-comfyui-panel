/**
 * Submission-unknown helpers: lost /prompt responses must not resubmit.
 * Recovery matches only by dsh_submission_id, never by create_time alone.
 * Pending intents are queryable by submissionId until TTL or the process-wide cap; agent dispose does not clear them.
 */
import assert from 'node:assert/strict'
import {
  PENDING_SUBMISSION_MAX,
  PENDING_SUBMISSION_TTL_MS,
  clearPendingSubmissionsForSession,
  findSessionPromptsInHistory,
  findSessionPromptsInQueue,
  findSubmissionInHistory,
  findSubmissionInQueue,
  getPendingSubmission,
  promptExtraData,
  prunePendingSubmissions,
  putPendingSubmission,
  submissionUnknownBody,
} from '../server/execution.js'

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

{
  const submittedAt = 1_000_000
  const history = {
    old: { prompt: [0, 'old', {}, { dsh_session_id: 's1', create_time: submittedAt - 60_000 }] },
    fresh: { prompt: [1, 'fresh', {}, { dsh_session_id: 's1', create_time: submittedAt + 10 }] },
    other: { prompt: [2, 'other', {}, { dsh_session_id: 's2', create_time: submittedAt + 10 }] },
    unstamped: { prompt: [3, 'unstamped', {}, { dsh_session_id: 's1' }] },
  }
  assert.deepEqual(findSessionPromptsInHistory(history, 's1', submittedAt), ['fresh'])
  const queue = {
    queue_running: [[1, 'old-run', {}, { dsh_session_id: 's1', create_time: submittedAt - 60_000 }]],
    queue_pending: [[2, 'new-run', {}, { dsh_session_id: 's1', create_time: submittedAt + 5 }]],
  }
  assert.deepEqual(findSessionPromptsInQueue(queue, 's1', submittedAt), ['new-run'])
}

{
  const workflow = { nodes: [{ id: 1 }], links: [] }
  const overrides = [{ nodeId: '12', field: 'steps', from: 20, to: 25 }]
  const seeds = { 12: { field: 'seed', value: 9 } }
  const extra = promptExtraData({
    sessionId: 's1',
    submissionId: 'sub-exact',
    revision: 3,
    workflow,
    overrides,
    seeds,
  })
  assert.equal(extra.dsh_session_id, 's1')
  assert.equal(extra.dsh_submission_id, 'sub-exact')
  assert.equal(extra.dsh_workflow_revision, 3)
  assert.deepEqual(extra.dsh_overrides, overrides)
  assert.deepEqual(extra.dsh_seeds, seeds)
  assert.deepEqual(extra.extra_pnginfo, { workflow })
  assert.equal('dsh_overrides' in (extra.extra_pnginfo ?? {}), false)

  const bare = promptExtraData({
    sessionId: 's1',
    submissionId: 'sub-bare',
    revision: 1,
    workflow,
  })
  assert.equal(bare.dsh_submission_id, 'sub-bare')
  assert.equal('dsh_overrides' in bare, false)
  assert.equal('dsh_seeds' in bare, false)
}

{
  const submissionId = 'sub-42'
  const queue = {
    queue_running: [],
    queue_pending: [[1, 'p-exact', {}, {
      dsh_session_id: 's1',
      dsh_submission_id: submissionId,
      create_time: 1_000_010,
    }, []]],
  }
  assert.deepEqual(findSubmissionInQueue(queue, 's1', submissionId), ['p-exact'])
  const history = {
    'p-exact': {
      prompt: [1, 'p-exact', {}, {
        dsh_session_id: 's1',
        dsh_submission_id: submissionId,
        create_time: 1_000_010,
      }],
    },
  }
  assert.deepEqual(findSubmissionInHistory(history, 's1', submissionId), ['p-exact'])
}

{
  const submittedAt = 1_000_000
  const nearby = {
    queue_running: [],
    queue_pending: [[1, 'p-near', {}, {
      dsh_session_id: 's1',
      create_time: submittedAt + 5,
    }, []]],
  }
  assert.deepEqual(findSubmissionInQueue(nearby, 's1', 'sub-missing'), [])
  const history = {
    'p-near': {
      prompt: [1, 'p-near', {}, {
        dsh_session_id: 's1',
        create_time: submittedAt + 5,
      }],
    },
  }
  assert.deepEqual(findSubmissionInHistory(history, 's1', 'sub-missing'), [])
  assert.deepEqual(findSessionPromptsInQueue(nearby, 's1', submittedAt), ['p-near'])
}

{
  const queue = {
    queue_running: [[1, 'p-other', {}, {
      dsh_session_id: 's1',
      dsh_submission_id: 'sub-other',
      create_time: 1_000_005,
    }, []]],
    queue_pending: [[2, 'p-mine', {}, {
      dsh_session_id: 's1',
      dsh_submission_id: 'sub-mine',
      create_time: 1_000_008,
    }, []]],
  }
  assert.deepEqual(findSubmissionInQueue(queue, 's1', 'sub-mine'), ['p-mine'])
  assert.deepEqual(findSubmissionInQueue(queue, 's1', 'sub-other'), ['p-other'])
  assert.deepEqual(findSubmissionInQueue(queue, 's1', 'sub-absent'), [])
  assert.deepEqual(findSubmissionInQueue(queue, 's2', 'sub-mine'), [])
  assert.deepEqual(findSubmissionInQueue(null, 's1', 'sub-mine'), [])
  assert.deepEqual(findSubmissionInHistory({}, 's1', 'sub-mine'), [])
}

{
  assert.equal(PENDING_SUBMISSION_TTL_MS, 15 * 60 * 1000)
  assert.equal(PENDING_SUBMISSION_MAX, 32)
  const now = 5_000_000
  const map2 = new Map()
  map2.set('stale', { sessionId: 's1', at: now - PENDING_SUBMISSION_TTL_MS - 1 })
  map2.set('alive', { sessionId: 's1', at: now - 1_000 })
  prunePendingSubmissions(map2, now)
  assert.equal(map2.has('stale'), false)
  assert.equal(map2.has('alive'), true)
  assert.deepEqual(getPendingSubmission(map2, 's1', 'stale', now), { kind: 'expired' })
  assert.equal(getPendingSubmission(map2, 's1', 'alive', now).kind, 'pending')
  assert.deepEqual(getPendingSubmission(map2, 's1', 'missing', now), { kind: 'expired' })
}

{
  // Cross-session lookup must not reveal or return a foreign pending entry.
  const map = new Map()
  const now = 1_000_000
  putPendingSubmission(map, 'sub-a', { sessionId: 's1', at: now, revision: 1 })
  assert.equal(getPendingSubmission(map, 's1', 'sub-a', now).kind, 'pending')
  assert.deepEqual(getPendingSubmission(map, 's2', 'sub-a', now), { kind: 'expired' })
  assert.equal(map.has('sub-a'), true, 'foreign lookup must not delete the owner entry')
}

{
  // Cap evicts the oldest insertion when a new unknown would exceed the max.
  const map = new Map()
  const now = 2_000_000
  for (let i = 0; i < PENDING_SUBMISSION_MAX; i++) {
    putPendingSubmission(map, 'sub-' + i, { sessionId: 's1', at: now + i })
  }
  assert.equal(map.size, PENDING_SUBMISSION_MAX)
  assert.equal(map.has('sub-0'), true)
  putPendingSubmission(map, 'sub-new', { sessionId: 's1', at: now + PENDING_SUBMISSION_MAX })
  assert.equal(map.size, PENDING_SUBMISSION_MAX)
  assert.equal(map.has('sub-0'), false)
  assert.equal(map.has('sub-1'), true)
  assert.equal(map.has('sub-new'), true)
}

{
  // Helper clear is available for tests; production does not clear on agent/disposed.
  const map = new Map()
  const now = 3_000_000
  putPendingSubmission(map, 'a', { sessionId: 's1', at: now })
  putPendingSubmission(map, 'b', { sessionId: 's2', at: now })
  putPendingSubmission(map, 'c', { sessionId: 's1', at: now })
  clearPendingSubmissionsForSession(map, 's1')
  assert.equal(map.has('a'), false)
  assert.equal(map.has('c'), false)
  assert.equal(map.has('b'), true)
}

{
  // Expired after TTL returns expired and drops the entry.
  const map = new Map()
  const at = 4_000_000
  putPendingSubmission(map, 'old', { sessionId: 's1', at })
  assert.deepEqual(getPendingSubmission(map, 's1', 'old', at + PENDING_SUBMISSION_TTL_MS + 1), { kind: 'expired' })
  assert.equal(map.has('old'), false)
}

{
  // Successful queue ids are never written. One unknown survives many later
  // ids that are not inserted (the contract for in-flight successes).
  const map = new Map()
  const now = 6_000_000
  putPendingSubmission(map, 'unknown-only', { sessionId: 's1', at: now, revision: 1 })
  for (let i = 0; i < PENDING_SUBMISSION_MAX * 2; i++) {
    // successes do not call putPendingSubmission
  }
  assert.equal(map.size, 1)
  assert.equal(map.has('unknown-only'), true)
}

{
  // A recovered mapping stays queryable within TTL and exposes promptId to the owner only.
  const map = new Map()
  const now = 7_000_000
  putPendingSubmission(map, 'sub-done', {
    sessionId: 's1',
    at: now,
    revision: 2,
    promptId: 'p-done',
    seeds: {},
  })
  const owned = getPendingSubmission(map, 's1', 'sub-done', now)
  assert.equal(owned.kind, 'pending')
  assert.equal(owned.entry.promptId, 'p-done')
  assert.deepEqual(getPendingSubmission(map, 's2', 'sub-done', now), { kind: 'expired' })
  assert.equal(map.get('sub-done')?.promptId, 'p-done', 'foreign lookup must not strip the mapping')
}

console.log('submission unknown helpers test passed')
