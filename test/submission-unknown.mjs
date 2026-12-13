/**
 * Submission-unknown helpers: lost /prompt responses must not resubmit.
 * Recovery matches only by dsh_submission_id, never by create_time alone.
 */
import assert from 'node:assert/strict'
import {
  findSessionPromptsInHistory,
  findSessionPromptsInQueue,
  findSubmissionInHistory,
  findSubmissionInQueue,
  promptExtraData,
  submissionUnknownBody,
} from '../execution.js'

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
  // extra_data carries the Host submission id beside the other dsh_* fields.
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
  // Exact match on session + submission id recovers the prompt.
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
  // A missing dsh_submission_id stays unknown: no time-based claim.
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
  // The older session listing still sees it by time; recovery must not use that.
  assert.deepEqual(findSessionPromptsInQueue(nearby, 's1', submittedAt), ['p-near'])
}

{
  // Another same-session prompt with a different submission id is not claimed.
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

console.log('submission unknown helpers test passed')
