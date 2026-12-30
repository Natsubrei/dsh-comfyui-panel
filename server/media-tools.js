import { extractVideoFrames, probeMedia } from './media-inspect.js'
import { listRunOutputs } from './outputs.js'

/**
 * Media inspection and frame extraction for files this session produced.
 * The file always comes from an owned run; arbitrary paths are never accepted.
 * @param {string} sessionId
 * @param {{
 *   ownedRun: (sessionId: string, promptId: string) => Promise<{ outputs?: unknown } | null>,
 *   downloadOutput: (item: { filename: string, subfolder: string, type?: string, kind?: string }, signal?: AbortSignal) => Promise<{ bytes: Uint8Array, mediaType: string } | { reason: string }>,
 *   ctx: any,
 *   imageRouteRefusal: (exec: any) => Promise<string | null>,
 *   probe?: typeof probeMedia,
 *   frames?: typeof extractVideoFrames,
 * }} deps
 */
export function mediaTool(sessionId, deps) {
  const {
    ownedRun, downloadOutput, ctx, imageRouteRefusal,
    probe = probeMedia, frames = extractVideoFrames,
  } = deps
  return {
    name: 'comfyui_media',
    description: 'Inspect the size, format, duration, codecs, or audio and video streams of one output from this session, or extract up to four JPEG frames from its video for an image-capable model. Inspection requires ffprobe on the DSH host. Frame extraction also requires ffmpeg there. Other media types can be previewed on the plugin Outputs page.',
    parameters: {
      type: 'object',
      required: ['action', 'promptId', 'outputId'],
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['inspect', 'frames'], description: 'inspect returns media metadata. frames extracts JPEG images from a video output.' },
        promptId: { type: 'string', minLength: 1, maxLength: 128, description: 'A ComfyUI run owned by this session.' },
        outputId: { type: 'string', minLength: 1, maxLength: 256, description: 'An output ID from comfyui_outputs mode=metadata for this prompt.' },
        count: { type: 'integer', minimum: 1, maximum: 4, description: 'Number of evenly spaced frames to extract. Defaults to 4. Ignored when times is set.' },
        times: { type: 'array', minItems: 1, maxItems: 4, uniqueItems: true, items: { type: 'number', minimum: 0 }, description: 'Exact frame times in seconds, at most four. Use instead of count.' },
      },
    },
    output: mediaOutput(),
    async execute(args, exec) {
      if (args?.action !== 'inspect' && args?.action !== 'frames') throw new Error('Select action inspect or frames.')
      if (typeof args?.promptId !== 'string' || args.promptId.length === 0) throw new Error('Select a promptId owned by this session.')
      if (typeof args?.outputId !== 'string' || args.outputId.length === 0) throw new Error('Select an outputId from comfyui_outputs mode=metadata.')
      const run = await ownedRun(sessionId, args.promptId)
      if (run === null) throw new Error('This ComfyUI prompt does not belong to this session.')
      const item = listRunOutputs(run).find(output => output.id === args.outputId)
      if (item === undefined) throw new Error(`No output with ID ${args.outputId} belongs to this run.`)
      if (args.action === 'frames' && item.kind !== 'video') throw new Error(`Frame extraction is only available for video outputs, not ${item.kind}.`)
      exec?.signal?.throwIfAborted()
      const attachments = args.action === 'frames' ? ctx?.get?.('attachments') : undefined
      if (args.action === 'frames') {
        const refusal = attachments === undefined || typeof attachments.saveImage !== 'function'
          ? 'no attachment service is mounted, so no frames were extracted'
          : await imageRouteRefusal(exec)
        if (typeof refusal === 'string') {
          const report = {
            promptId: args.promptId,
            outputId: item.id,
            filename: item.filename,
            frames: [],
            attached: 0,
            skippedFrames: [],
            framesNote: refusal,
          }
          return { text: JSON.stringify(report, null, 2).slice(0, 20000) }
        }
      }
      const fetched = await downloadOutput(item, exec?.signal)
      if ('reason' in fetched) throw new Error(`Could not read ${item.filename}: ${fetched.reason}`)
      exec?.signal?.throwIfAborted()
      if (args.action === 'inspect') {
        const metadata = await probe(fetched.bytes, item.filename)
        return { text: JSON.stringify({ promptId: args.promptId, outputId: item.id, filename: item.filename, ...metadata }, null, 2).slice(0, 20000) }
      }
      const options = args.times !== undefined ? { times: args.times } : { count: args.count ?? 4 }
      const result = await frames(fetched.bytes, item.filename, options)
      exec?.signal?.throwIfAborted()
      const stored = []
      const skippedFrames = []
      for (const [index, frame] of result.frames.entries()) {
        try {
          const attachment = await attachments.saveImage({
            data: frame.bytes, mediaType: frame.mediaType, name: `frame-${index + 1}.jpg`,
          })
          stored.push({ attachment })
        } catch (error) {
          skippedFrames.push({ index, reason: error instanceof Error ? error.message : String(error) })
        }
      }
      const report = {
        promptId: args.promptId,
        outputId: item.id,
        filename: item.filename,
        metadata: result.metadata,
        frames: result.frames.map((frame, index) => ({ index, time: frame.time, mediaType: frame.mediaType })),
        attached: stored.length,
        skippedFrames,
        framesNote: skippedFrames.length > 0 ? 'some frames could not be attached' : null,
      }
      return {
        text: JSON.stringify(report, null, 2).slice(0, 20000),
        ...(stored.length > 0 ? { images: stored } : {}),
      }
    },
  }
}

/** Text plus durable image attachments for extracted video frames. */
function mediaOutput() {
  return {
    schema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        images: {
          type: 'array',
          items: {
            type: 'object',
            properties: { attachment: { type: 'object', additionalProperties: true } },
            required: ['attachment'],
            additionalProperties: false,
          },
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
    render(_args, value) {
      /** @type {any[]} */
      const blocks = [{ type: 'text', text: value.text }]
      for (const image of value.images ?? []) blocks.push({ type: 'image', attachment: image.attachment })
      return blocks
    },
  }
}
