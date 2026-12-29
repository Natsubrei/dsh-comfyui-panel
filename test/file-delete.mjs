/**
 * Unit tests for local media deletion safety (unit layer, see `test/run.mjs`).
 *
 * Deletion is permanent, so the rules under test are the ones standing between
 * a browser click and an unintended `unlink` on the DSH host: a plugin-owned
 * running process, a verified ComfyUI checkout and roots, the same media list
 * as Outputs, strict single-name filtering, symlink/root refusal, and
 * panel-only routing (never exposed to the AI tool).
 */
import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, parse, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createLibrary } from '../server/library.js'
import { listRunOutputs } from '../server/outputs.js'
import { deleteLocalMedia, isDeletableMediaName, resolveDeleteRoots } from '../server/file-delete.js'

// 1. Inputs and outputs share the supported image, video and audio
// extensions. Paths, hidden names, code files and other media types are refused.
const outputNames = [
  'a.png', 'Photo.JPG', 'a.jpeg', 'b.webp', 'c.gif', 'd.apng', 'e.avif',
  'f.mp4', 'g.webm', 'h.mkv', 'i.mov', 'j.avi',
  'voice.WAV', 'a.mp3', 'a.ogg', 'a.flac', 'a.m4a', 'a.aac',
]
for (const good of outputNames) assert.equal(isDeletableMediaName(good), true, good)
for (const good of outputNames) assert.equal(isDeletableMediaName(good, 'output'), true, good)
for (const bad of ['../a.png', 'sub/a.png', 'a\\b.png', '.hidden.png', '..', 'main.py', 'workflow.json', 'a.png.exe', '', 'a\0.png', 'a.bmp', 'a.txt']) {
  assert.equal(isDeletableMediaName(bad), false, String(bad))
}
for (const good of outputNames) assert.equal(isDeletableMediaName(good, 'input'), true, good)
for (const bad of ['a.bmp', 'a.txt', '../a.png', '.hidden.png', 'a.png.exe']) {
  assert.equal(isDeletableMediaName(bad, 'input'), false, String(bad))
}
assert.equal(isDeletableMediaName('a.png', /** @type {any} */ ('other')), false)

const root = mkdtempSync(join(tmpdir(), 'comfy-delete-test-'))
try {
  writeFileSync(join(root, 'main.py'), '')
  const inputDir = join(root, 'input')
  const outputDir = join(root, 'output')
  const outsideDir = join(root, 'outside')
  const linkedRoot = join(root, 'linked-root')
  for (const dir of [inputDir, outputDir, outsideDir, linkedRoot]) mkdirSync(dir)
  writeFileSync(join(inputDir, 'keep.png'), 'png')
  writeFileSync(join(inputDir, 'drop.png'), 'png')
  writeFileSync(join(inputDir, 'voice.WAV'), 'wav')
  writeFileSync(join(inputDir, 'clip.mp4'), 'mp4')
  writeFileSync(join(inputDir, 'gif.gif'), 'gif')
  writeFileSync(join(inputDir, 'notes.txt'), 'txt')
  writeFileSync(join(outputDir, 'result.png'), 'png')
  writeFileSync(join(outsideDir, 'secret.png'), 'secret')

  // A normal Windows shell without Developer Mode cannot create symlinks.
  // Keep the symlink cases where the platform supports them and skip the
  // assertions there; the name/root checks above still run everywhere.
  let symlinks = false
  try {
    symlinkSync(join(outsideDir, 'secret.png'), join(inputDir, 'link.png'))
    symlinkSync(outsideDir, join(inputDir, 'escape.png'), 'dir')
    symlinkSync(join(outsideDir, 'secret.png'), join(linkedRoot, 'main.py'))
    symlinks = true
  } catch (error) {
    if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'ENOSYS'].includes(error?.code)) throw error
  }

  // 2. Only a plugin-owned, running, unattached child with a confirmed
  // checkout can delete. A saved/detected directory alone is never enough.
  const settings = { cwd: root, inputDir, outputDir }
  const running = (facts) => ({ owned: true, state: 'running', attached: false, restartRequired: false, remote: false, configured: false, ...facts })
  assert.equal(resolveDeleteRoots({ upstream: 'http://127.0.0.1:8188/', serviceFacts: { settings } }).allowed, false, 'the old settings-only shape is not an owned process')
  assert.equal(resolveDeleteRoots({ upstream: 'http://192.168.1.20:8188/', serviceFacts: running({ settings }) }).allowed, false)
  assert.equal(resolveDeleteRoots({ upstream: 'https://comfy.example.com/', serviceFacts: running({ settings }) }).allowed, false)
  assert.equal(resolveDeleteRoots({ upstream: 'http://127.0.0.1:8188/comfyui/', serviceFacts: running({ settings }) }).allowed, false, 'a URL path prefix is not a direct ComfyUI root')
  assert.equal(resolveDeleteRoots({ upstream: 'http://127.0.0.1/', serviceFacts: running({ settings }) }).allowed, false, 'a default-port URL is connection-only')
  assert.equal(resolveDeleteRoots({ upstream: 'http://127.0.0.1:8188/', serviceFacts: running({ settings: { cwd: outsideDir } }) }).allowed, false, 'a folder without main.py is not a checkout')
  for (const [label, change] of Object.entries({
    external: { owned: false, state: 'external' },
    stopped: { owned: false, state: 'stopped' },
    attached: { attached: true },
    pending: { restartRequired: true },
    remote: { remote: true },
  })) {
    assert.equal(resolveDeleteRoots({ upstream: 'http://127.0.0.1:8188/', serviceFacts: running({ settings, ...change }) }).allowed, false, label)
  }
  assert.equal(resolveDeleteRoots({
    upstream: 'http://127.0.0.1:8188/',
    serviceFacts: running({ settings: null, detected: root }),
  }).allowed, false, 'a discovered folder is not a confirmed launch directory')
  const roots = resolveDeleteRoots({ upstream: 'http://localhost:8188/', serviceFacts: running({ settings }) })
  assert.equal(roots.allowed, true)
  assert.equal(roots.cwd, root)
  assert.equal(roots.inputDir, inputDir)
  assert.equal(roots.outputDir, outputDir)
  if (symlinks) {
    assert.equal(resolveDeleteRoots({
      upstream: 'http://localhost:8188/',
      serviceFacts: running({ settings: { cwd: linkedRoot, inputDir, outputDir } }),
    }).allowed, false, 'main.py linked outside this checkout is not this checkout')
  }

  // A filesystem root is never an allowed media directory, even on Windows
  // where the old `length < 2` check passed `C:\`.
  const filesystemRoot = parse(resolve('/')).root
  assert.equal(resolveDeleteRoots({
    upstream: 'http://127.0.0.1:8188/',
    serviceFacts: running({ settings: { cwd: root, inputDir: filesystemRoot, outputDir } }),
  }).allowed, false)

  // 3. Profile supervise args follow ComfyUI: base-directory moves defaults,
  // individual flags override it, relative paths use the child cwd, and the
  // last repeated flag wins.
  const baseA = join(root, 'base-a')
  const baseB = join(root, 'base-b')
  const overrideOut = join(root, 'override-out')
  const customIn = join(root, 'custom-in')
  for (const dir of [join(baseA, 'input'), join(baseA, 'output'), join(baseB, 'input'), join(baseB, 'output'), overrideOut, customIn]) {
    mkdirSync(dir, { recursive: true })
  }
  const profile = (args, facts = {}) => resolveDeleteRoots({
    upstream: 'http://127.0.0.1:8188/',
    serviceFacts: running({ configured: true, settings: { cwd: root }, ...facts }),
    supervise: { enabled: true, cwd: root, command: 'python3', args },
  })
  assert.equal(resolveDeleteRoots({
    upstream: 'http://127.0.0.1:8188/',
    serviceFacts: running({ configured: true, settings: { cwd: root } }),
    supervise: { enabled: false, cwd: root },
  }).allowed, false, 'profile facts without an enabled profile plan are not trusted')
  {
    const argsRoots = resolveDeleteRoots({
      upstream: 'http://127.0.0.1:8188/',
      serviceFacts: running({ configured: true, settings: { cwd: root } }),
      supervise: { enabled: true, cwd: root, command: 'python3', args: ['main.py', '--output-directory', outputDir, `--input-directory=${inputDir}`] },
    })
    assert.equal(argsRoots.allowed, true)
    assert.equal(argsRoots.inputDir, inputDir)
    assert.equal(argsRoots.outputDir, outputDir)
  }
  {
    const defaults = profile(['main.py'])
    assert.equal(defaults.allowed, true)
    assert.equal(defaults.inputDir, inputDir)
    assert.equal(defaults.outputDir, outputDir)
    const ignored = profile(['main.py'], { settings: { cwd: root, inputDir: filesystemRoot, outputDir: filesystemRoot } })
    assert.equal(ignored.allowed, true, 'a profile launch follows its args, not unused panel settings')
    assert.equal(ignored.inputDir, inputDir)
    assert.equal(ignored.outputDir, outputDir)
  }
  {
    const relative = profile(['main.py', '--input-directory', 'custom-in', '--output-directory', 'override-out'])
    assert.equal(relative.allowed, true)
    assert.equal(relative.inputDir, customIn, 'relative --input-directory resolves against the child cwd')
    assert.equal(relative.outputDir, overrideOut, 'relative --output-directory resolves against the child cwd')
  }
  {
    const base = profile(['main.py', '--base-directory', 'base-a'])
    assert.equal(base.allowed, true)
    assert.equal(base.inputDir, join(baseA, 'input'))
    assert.equal(base.outputDir, join(baseA, 'output'))
  }
  {
    const mixed = profile(['main.py', '--base-directory=base-a', '--output-directory', 'override-out'])
    assert.equal(mixed.allowed, true)
    assert.equal(mixed.inputDir, join(baseA, 'input'))
    assert.equal(mixed.outputDir, overrideOut, '--output-directory overrides --base-directory')
  }
  {
    const last = profile(['main.py', '--base-directory', 'base-a', '--base-directory', 'base-b'])
    assert.equal(last.outputDir, join(baseB, 'output'), 'the last repeated --base-directory wins')
    assert.equal(last.inputDir, join(baseB, 'input'))
  }
  assert.equal(profile(['main.py', '--base-dir', 'base-a']).allowed, false, 'an abbreviated directory flag is not guessed')
  assert.equal(profile(['main.py', '--output-directory=']).allowed, false, 'an empty directory flag is not trusted')
  assert.equal(profile(['main.py', '--input-directory']).allowed, false, 'a missing directory value is not trusted')

  // Only an explicit entry resolving to this checkout's main.py is accepted;
  // unknown wrappers, another main.py, and trailing `--` args stay read-only.
  {
    const launch = (command, args) => resolveDeleteRoots({
      upstream: 'http://127.0.0.1:8188/',
      serviceFacts: running({ configured: true, settings: { cwd: root } }),
      supervise: { enabled: true, cwd: root, command, args },
    })
    assert.equal(launch('python3', ['-u', 'main.py']).allowed, true, 'a safe flag-only Python option before main.py is standard')
    assert.equal(launch('python3', ['-O', '-B', 'main.py']).allowed, true, 'several safe flag-only options before main.py are standard')
    assert.equal(launch('python3', [join(root, 'main.py'), '--listen', '127.0.0.1']).allowed, true, 'an absolute main.py resolving to this checkout is standard')
    assert.equal(launch(join(root, 'main.py'), ['--listen', '127.0.0.1']).allowed, true, 'a main.py command is an explicit entry')
    assert.equal(launch(undefined, ['main.py']).allowed, false, 'a launch without a command is not confirmed')
    assert.equal(launch('bash', ['main.py']).allowed, false, 'a shell wrapper is not assumed to keep the checkout')
    assert.equal(launch('bash', ['-c', 'python main.py']).allowed, false, 'an inline wrapper is not parsed as main.py')
    assert.equal(launch('uv', ['run', 'python', 'main.py']).allowed, false, 'a runner wrapper is not assumed to keep the checkout')
    assert.equal(launch('python3', [join(outsideDir, 'main.py')]).allowed, false, 'main.py outside this checkout is refused')
    assert.equal(launch('python3', ['other/main.py']).allowed, false, 'a main.py subpath is not this checkout entry')
    assert.equal(launch('python3', ['-c', 'main.py']).allowed, false, 'Python -c has no script entry')
    assert.equal(launch('python3', ['-m', 'comfy']).allowed, false, 'Python -m has no script entry')
    assert.equal(launch('python3', ['-cfoo', 'main.py']).allowed, false, 'attached -c code is not a script entry')
    assert.equal(launch('python3', ['-mfoo', 'main.py']).allowed, false, 'attached -m module is not a script entry')
    assert.equal(launch('python3', ['-uB', 'main.py']).allowed, false, 'unlisted combined options are not guessed')
    assert.equal(launch('python3', ['-X', 'dev', 'main.py']).allowed, false, 'a value-taking Python option is not skipped')
    assert.equal(launch('python3', ['main.py', '--', '--unknown']).allowed, false, 'unknown args after -- are not guessed')
    assert.equal(launch('python3', ['main.py', '--']).allowed, true, 'a bare -- separator adds nothing')
  }

  // 4. Actual deletion works for top-level media files and refuses escapes.
  assert.deepEqual(deleteLocalMedia({ roots, scope: 'input', name: 'drop.png' }), { deleted: true, scope: 'input', name: 'drop.png' })
  assert.equal(existsSync(join(inputDir, 'drop.png')), false)
  assert.throws(() => deleteLocalMedia({ roots, scope: 'input', name: '../outside/secret.png' }))
  assert.throws(() => deleteLocalMedia({ roots, scope: 'input', name: 'notes.txt' }), /filename/)
  assert.deepEqual(deleteLocalMedia({ roots, scope: 'input', name: 'voice.WAV' }), { deleted: true, scope: 'input', name: 'voice.WAV' })
  assert.deepEqual(deleteLocalMedia({ roots, scope: 'input', name: 'clip.mp4' }), { deleted: true, scope: 'input', name: 'clip.mp4' })
  assert.deepEqual(deleteLocalMedia({ roots, scope: 'input', name: 'gif.gif' }), { deleted: true, scope: 'input', name: 'gif.gif' })
  assert.throws(() => deleteLocalMedia({ roots, scope: 'other', name: 'keep.png' }), /scope/)
  assert.throws(() => deleteLocalMedia({ roots: { ...roots, allowed: false }, scope: 'output', name: 'result.png' }), /only available on a local/i)
  assert.equal(existsSync(join(outputDir, 'result.png')), true)
  assert.throws(
    () => deleteLocalMedia({ roots: { ...roots, inputDir: filesystemRoot }, scope: 'input', name: 'keep.png' }),
    /filesystem root/i,
    'defense in depth: a root base directory is refused',
  )
  if (symlinks) {
    assert.throws(() => deleteLocalMedia({ roots, scope: 'input', name: 'link.png' }), /symlink/i)
    assert.equal(existsSync(join(outsideDir, 'secret.png')), true, 'symlink target was never deleted')
    assert.throws(() => deleteLocalMedia({ roots, scope: 'input', name: 'escape.png' }), /symlink/i, 'a directory symlink with a media name is refused')
    assert.equal(lstatSync(join(inputDir, 'link.png')).isSymbolicLink(), true)
  }
  assert.deepEqual(deleteLocalMedia({ roots, scope: 'output', name: 'result.png' }), { deleted: true, scope: 'output', name: 'result.png' })
  assert.equal(existsSync(join(outputDir, 'result.png')), false)

  // 5. Library exposes deletion ONLY through panel(), never the assistant
  // execute() tool. The server-side ownership check needs name+promptId+outputId.
  const calls = []
  const run = { outputs: { 9: { images: [{ filename: 'via-panel.png', subfolder: '', type: 'output' }] } } }
  const [outputItem] = listRunOutputs(run)
  const library = createLibrary({
    fetchJson: async () => { throw new Error('no network in unit test') },
    resolveKey: async () => undefined,
    checkDependencies: async () => { throw new Error('unused') },
    listLocal: async () => ({ items: [] }),
    localGraph: async () => ({}),
    save: async () => ({ name: 'test' }),
    ownedRun: async (sessionId, promptId) => sessionId === 's1' && promptId === 'p1' ? run : null,
    downloadOutputImage: async () => ({ reason: 'unused' }),
    deleteMedia: (scope, name) => { calls.push({ scope, name }); return deleteLocalMedia({ roots, scope, name }) },
  })
  writeFileSync(join(outputDir, 'via-panel.png'), 'x')
  const req = args => library.panel(new Request('http://host/api/comfyui/library', {
    method: 'POST', body: JSON.stringify({ sessionId: 's1', ...args }),
  }))
  const result = await req({ action: 'delete-output', promptId: 'p1', outputId: outputItem.id, name: outputItem.filename })
  assert.deepEqual(result, { deleted: true, scope: 'output', name: 'via-panel.png' })
  assert.equal(existsSync(join(outputDir, 'via-panel.png')), false)
  await assert.rejects(
    library.execute('s1', { action: 'delete-input', name: 'keep.png' }, new AbortController().signal),
    /Unknown library action/u,
  )
  assert.equal(calls.length, 1)
  assert.equal(existsSync(join(inputDir, 'keep.png')), true)
} finally {
  rmSync(root, { recursive: true, force: true })
}

console.log('file-delete test passed')
