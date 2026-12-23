/**
 * Markdown subset for assistant replies: block and inline parsing, plus React
 * children rendering (never raw HTML). A full engine is a dependency this bundle
 * cannot carry, so this is the subset a reply actually uses; everything below
 * builds React children, never HTML, so a graph title or a tool result cannot
 * inject markup into the DSH page. Built once with the panel's React bindings.
 */

export function createMarkdown({ h, useState }) {
  /** Link schemes the column renders; anything else stays plain text. */
  const SAFE_LINK = /^(?:https?:|mailto:)/iu
  /** A fenced block's opening line: three backticks or three tildes, then a language. */
  const FENCE_OPEN = /^\s*(```|~~~)\s*([^\s`]*)\s*$/u
  /** An inline code span: single or double backticks. */
  const INLINE_CODE = new RegExp('^(?:(``)([\\s\\S]+?)\\1|`([^`\\n]+)`)', 'u')
  /** A heading: one to six hashes and a space. */
  const HEADING = /^(#{1,6})\s+(.*)$/u
  /** A horizontal rule: three or more of one marker. */
  const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/u
  /** A blockquote line. */
  const QUOTE = /^\s*>\s?(.*)$/u
  /** A list item: a bullet, or "1." / "1)". */
  const LIST_ITEM = /^( *)([-*+]|\d+[.)])\s+(.*)$/u
  /** A table's separator row, under a header row. */
  const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/u
  /** A bare http(s) URL in running text; trailing unmatched parens are stripped below. */
  const BARE_URL = /^https?:\/\/[^\s<>"'`]+/iu

  /** Join soft-wrapped lines: no space between CJK characters, one space otherwise. */
  function joinSoftLines(lines) {
    let out = ''
    for (const raw of lines) {
      const line = String(raw).trim()
      if (line === '') continue
      if (out === '') { out = line; continue }
      const prev = out.at(-1)
      const next = line[0]
      const cjk = /[⺀-鿿豈-﫿＀-￯]/u
      out += (cjk.test(prev) && cjk.test(next)) ? line : ' ' + line
    }
    return out
  }

  /**
   * Split one line into inline tokens.
   *
   * Code, strong, bold-italic, emphasis, strike, images, links and bare URLs
   * are recognised; the underscore is deliberately not an emphasis marker:
   * tool names and paths are full of snake_case, and a renderer that
   * italicises them makes every tool name look broken.
   *
   * @param {string} line - one line of markdown.
   * @returns {{ type: string, text: string, href?: string }[]} tokens in order.
   */
  function parseInline(line) {
    /** @type {{ type: string, text: string, href?: string }[]} */
    const tokens = []
    let rest = String(line ?? '')
    while (rest.length > 0) {
      const code = INLINE_CODE.exec(rest)
      if (code !== null) {
        tokens.push({ type: 'code', text: (code[2] ?? code[3] ?? '').trim() })
        rest = rest.slice(code[0].length)
        continue
      }
      // An image is not a link with a stray bang. A workspace path is not a
      // URL the page can open, so it stays a token and the renderer says so.
      const image = /^!\[([^\]]*)\]\(([^)\s]+)\)/u.exec(rest)
      if (image !== null) {
        tokens.push({ type: 'image', text: image[1], href: image[2] })
        rest = rest.slice(image[0].length)
        continue
      }
      const link = /^\[([^\]]*)\]\(([^)\s]+)\)/u.exec(rest)
      if (link !== null) {
        tokens.push({ type: 'link', text: link[1].length > 0 ? link[1] : link[2], href: link[2] })
        rest = rest.slice(link[0].length)
        continue
      }
      const bare = BARE_URL.exec(rest)
      if (bare !== null) {
        let url = bare[0]
        // Strip punctuation wrapping or punctuating the URL, keeping balanced parens.
        url = url.replace(/[，。；：！？、.,;:!?]+$/u, '')
        while (url.endsWith(')')) {
          const opens = (url.match(/\(/gu) ?? []).length
          const closes = (url.match(/\)/gu) ?? []).length
          if (closes > opens) url = url.slice(0, -1).replace(/[.,;:!?，。]+$/u, '')
          else break
        }
        tokens.push({ type: 'link', text: url, href: url })
        rest = bare[0].slice(url.length) + rest.slice(bare[0].length)
        continue
      }
      const boldEm = /^\*\*\*([^*]+)\*\*\*/u.exec(rest)
      if (boldEm !== null) {
        tokens.push({ type: 'strongEm', text: boldEm[1] })
        rest = rest.slice(boldEm[0].length)
        continue
      }
      const strong = /^\*\*([^*]+)\*\*/u.exec(rest) ?? /^__([^_]+)__/u.exec(rest)
      if (strong !== null) {
        tokens.push({ type: 'strong', text: strong[1] })
        rest = rest.slice(strong[0].length)
        continue
      }
      const strike = /^~~([^~]+)~~/u.exec(rest)
      if (strike !== null) {
        tokens.push({ type: 'strike', text: strike[1] })
        rest = rest.slice(strike[0].length)
        continue
      }
      const em = /^\*([^*\n]+)\*/u.exec(rest)
      if (em !== null) {
        tokens.push({ type: 'em', text: em[1] })
        rest = rest.slice(em[0].length)
        continue
      }
      const plain = /^[^`\[\]*_~hH\n]+/u.exec(rest)
      if (plain !== null) {
        tokens.push({ type: 'text', text: plain[0] })
        rest = rest.slice(plain[0].length)
        continue
      }
      const nonUrl = /^https?:?(?!\/\/)./iu.exec(rest)
      if (nonUrl !== null) {
        tokens.push({ type: 'text', text: nonUrl[0] })
        rest = rest.slice(nonUrl[0].length)
        continue
      }
      tokens.push({ type: 'text', text: rest[0] })
      rest = rest.slice(1)
    }
    // A lone character that starts no span (the underscore in a tool name,
    // a bracket that opens nothing) arrives as its own token. Join runs of
    // plain text so the caller sees words, not characters.
    const merged = []
    for (const token of tokens) {
      const last = merged[merged.length - 1]
      if (token.type === "text" && last !== undefined && last.type === "text") last.text += token.text
      else merged.push({ ...token })
    }
    return merged
  }

  /**
   * Parse a message into the blocks the column renders.
   *
   * A wrapped list item starts a paragraph instead of continuing the bullet:
   * that is what the model's own wrapping looks like, and joining it needs
   * indentation state this subset does not carry.
   *
   * @param {string} text - the markdown source.
   * @returns {any[]} blocks: paragraph, heading, code, list, quote, table, hr.
   */
  function parseMarkdown(text) {
    const lines = String(text ?? '').replace(/\r\n?/gu, '\n').split('\n')
    /** @type {any[]} */
    const blocks = []
    /** Whether this line opens a block that ends a paragraph. */
    const startsBlock = (line, next) => /^\s*$/u.test(line)
      || FENCE_OPEN.test(line) || HEADING.test(line) || RULE.test(line)
      || QUOTE.test(line) || LIST_ITEM.test(line)
      || (line.includes('|') && typeof next === 'string' && TABLE_RULE.test(next))
    let index = 0
    while (index < lines.length) {
      const line = lines[index]
      if (/^\s*$/u.test(line)) {
        index += 1
        continue
      }
      const fence = FENCE_OPEN.exec(line)
      if (fence !== null) {
        const closing = new RegExp('^\\s*' + fence[1] + '\\s*$', 'u')
        /** @type {string[]} */
        const body = []
        index += 1
        while (index < lines.length && !closing.test(lines[index])) {
          body.push(lines[index])
          index += 1
        }
        index += 1
        blocks.push({ type: 'code', lang: fence[2], text: body.join('\n') })
        continue
      }
      const heading = HEADING.exec(line)
      if (heading !== null) {
        blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] })
        index += 1
        continue
      }
      if (RULE.test(line)) {
        blocks.push({ type: 'hr' })
        index += 1
        continue
      }
      if (QUOTE.test(line)) {
        /** @type {string[]} */
        const body = []
        while (index < lines.length) {
          const quoted = QUOTE.exec(lines[index])
          if (quoted !== null) { body.push(quoted[1]); index += 1; continue }
          // Lazy continuation of a quoted paragraph and blank quote separators.
          if (/^\s*$/u.test(lines[index]) && QUOTE.test(lines[index + 1] ?? '')) {
            body.push(''); index += 1; continue
          }
          break
        }
        blocks.push({ type: 'quote', text: body.join('\n') })
        continue
      }
      if (line.includes('|') && index + 1 < lines.length && TABLE_RULE.test(lines[index + 1])) {
        const splitRow = value => {
          const clean = value.trim().replace(/^\|/u, '').replace(/(?<!\\)\|$/u, '').replace(/\\\|/gu, '\u0000')
          return clean.split('|').map(cell => cell.trim().replace(/\u0000/gu, '|'))
        }
        const align = splitRow(lines[index + 1]).map(cell => {
          const left = cell.startsWith(':'), right = cell.endsWith(':')
          return left && right ? 'center' : right ? 'right' : left ? 'left' : undefined
        })
        const header = splitRow(line)
        /** @type {string[][]} */
        const rows = []
        index += 2
        while (index < lines.length && lines[index].includes('|') && !/^\s*$/u.test(lines[index])) {
          rows.push(splitRow(lines[index]))
          index += 1
        }
        const block = { type: 'table', header, rows }
        if (align.some(value => value !== undefined)) {
          Object.defineProperty(block, 'align', { value: align, enumerable: false })
        }
        blocks.push(block)
        continue
      }
      const item = LIST_ITEM.exec(line)
      if (item !== null) {
        const ordered = /^\d/u.test(item[2])
        /** @type {string[]} */
        const items = []
        /** @type {{ text: string, checked?: boolean, sub?: string[] }[]} */
        const details = []
        const nextItemIndex = from => {
          let cursor = from
          while (cursor < lines.length && /^\s*$/u.test(lines[cursor])) cursor += 1
          return cursor
        }
        while (index < lines.length) {
          index = nextItemIndex(index)
          const next = index < lines.length ? LIST_ITEM.exec(lines[index]) : null
          if (next === null || /^\d/u.test(next[2]) !== ordered || next[1].length >= 2) break
          let bodyText = next[3]
          let checked
          const task = /^\[([ xX])\]\s+(.*)$/u.exec(bodyText)
          if (task !== null) { checked = task[1].toLowerCase() === 'x'; bodyText = task[2] }
          items.push(bodyText)
          details.push(checked === undefined ? { text: bodyText } : { text: bodyText, checked })
          index += 1
          // Indented continuation lines and nested bullets stay on this item.
          while (index < lines.length) {
            const raw = lines[index]
            if (/^\s*$/u.test(raw)) {
              const ahead = nextItemIndex(index)
              const after = ahead < lines.length ? LIST_ITEM.exec(lines[ahead]) : null
              if (after !== null && after[1].length >= 2 && /^\d/u.test(after[2]) === ordered) {
                index = ahead
                continue
              }
              break
            }
            const indent = /^( *)/u.exec(raw)[1].length
            const sub = LIST_ITEM.exec(raw)
            if (indent >= 2 && sub !== null) {
              details[details.length - 1].sub = details[details.length - 1].sub ?? []
              details[details.length - 1].sub.push(sub[3])
              index += 1
            } else if (indent >= 2) {
              details[details.length - 1].text = joinSoftLines([details[details.length - 1].text, raw])
              index += 1
            } else {
              break
            }
          }
          // Stop at blank lines unless another same-kind item follows.
          const ahead = nextItemIndex(index)
          const after = ahead < lines.length ? LIST_ITEM.exec(lines[ahead]) : null
          if (after !== null && after[1].length === 0 && /^\d/u.test(after[2]) === ordered) {
            index = ahead
            continue
          }
          break
        }
        const block = { type: 'list', ordered, items }
        if (details.some((entry, i) => entry.checked !== undefined || entry.text !== items[i] || (entry.sub && entry.sub.length))) {
          Object.defineProperty(block, 'details', { value: details, enumerable: false })
        }
        blocks.push(block)
        continue
      }
      /** @type {string[]} */
      const paragraph = [line]
      index += 1
      while (index < lines.length && !startsBlock(lines[index], lines[index + 1])) {
        paragraph.push(lines[index])
        index += 1
      }
      blocks.push({ type: 'paragraph', text: joinSoftLines(paragraph) })
    }
    return blocks
  }

  /**
   * Render inline tokens as React children.
   * @param {{ type: string, text: string, href?: string }[]} tokens - from parseInline.
   * @returns {any[]} children in order.
   */
  function renderInline(tokens, depth = 0) {
    const nested = text => depth >= 4 ? [text] : renderInline(parseInline(text), depth + 1)
    return tokens.map((token, index) => {
      const key = 'i' + index
      if (token.type === 'code') return h('code', { key, className: 'dsh-comfyui-md-inline-code' }, token.text)
      if (token.type === 'strong') return h('strong', { key }, ...nested(token.text))
      if (token.type === 'strongEm') return h('strong', { key, className: 'dsh-comfyui-md-strongem' }, h('em', null, ...nested(token.text)))
      if (token.type === 'em') return h('em', { key }, ...nested(token.text))
      if (token.type === 'strike') return h('del', { key }, token.text)
      if (token.type === 'image') {
        const href = typeof token.href === 'string' ? token.href : ''
        const name = token.text !== '' ? token.text : href
        if (SAFE_LINK.test(href)) {
          return h('img', { key, className: 'dsh-comfyui-md-image', src: href, alt: name })
        }
        return h('span', { key, className: 'dsh-comfyui-md-file' }, token.text !== '' ? `${token.text}: ${href}` : href)
      }
      if (token.type === 'link') {
        // A non-http scheme stays text: a reply must not be able to ship a
        // javascript: link onto the DSH page.
        if (typeof token.href !== 'string' || !SAFE_LINK.test(token.href)) return h('span', { key }, token.text)
        const label = token.text === token.href ? [token.text] : nested(token.text)
        return h('a', { key, href: token.href, target: '_blank', rel: 'noreferrer noopener' }, ...label)
      }
      return token.text
    })
  }

  /**
   * Copy text to the clipboard.
   * @param {string} text - what to copy.
   * @returns {Promise<boolean>} whether the browser took it.
   */
  async function copyText(text) {
    try {
      if (typeof navigator === 'undefined' || navigator.clipboard === undefined) return false
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return false
    }
  }

  /**
   * One fenced block, with its own copy control.
   * @param {{ lang?: string, text: string, t: (key: string) => string }} props - language, body, locale.
   * @returns {any} the block.
   */
  function CodeBlock({ lang, text, t }) {
    const [copied, setCopied] = useState(false)
    const label = typeof lang === 'string' && lang.length > 0 ? lang : t('codeBlock')
    return h('div', { className: 'dsh-comfyui-md-code' },
      h('div', { className: 'dsh-comfyui-md-code-head' },
        h('span', { className: 'dsh-comfyui-md-lang' }, label),
        h('button', {
          type: 'button',
          className: 'dsh-comfyui-md-copy',
          'aria-label': copied ? t('copied') : t('copy'),
          onClick: () => {
            void copyText(text).then(ok => {
              if (!ok) return
              setCopied(true)
              setTimeout(() => setCopied(false), 1400)
            })
          },
        }, copied ? t('copied') : t('copy')),
      ),
      h('pre', { className: 'dsh-comfyui-md-pre' }, h('code', null, text)),
    )
  }

  /**
   * Render a message as markdown.
   * @param {string} text - the message body.
   * @param {(key: string) => string} t - the locale bound in apply.
   * @param {boolean} [preserveLines] - keep literal line breaks (user messages).
   * @returns {any} one element wrapping the blocks.
   */
  function renderMarkdown(text, t, preserveLines = false) {
    if (preserveLines) {
      const lines = String(text ?? '').replace(/\r\n?/gu, '\n').split('\n')
      return h('div', { className: 'dsh-comfyui-md dsh-comfyui-md-plain' }, ...lines.map((line, index) =>
        h('div', { key: 'l' + index, className: 'dsh-comfyui-md-line' },
          line.length > 0 ? renderInline(parseInline(line)) : ' ')))
    }
    return h('div', { className: 'dsh-comfyui-md' }, ...parseMarkdown(text).map((block, index) => {
      const key = 'b' + index
      if (block.type === 'code') return h(CodeBlock, { key, lang: block.lang, text: block.text, t })
      // A reply's own headings are never document headings: keep them one
      // step down so a single "#" cannot out-size the column's title.
      if (block.type === 'heading') return h('h' + Math.min(4, block.level + 1), { key, className: 'dsh-comfyui-md-heading', 'data-level': Math.min(4, block.level + 1) }, ...renderInline(parseInline(block.text)))
      if (block.type === 'hr') return h('hr', { key, className: 'dsh-comfyui-md-rule' })
      if (block.type === 'quote') {
        return h('blockquote', { key, className: 'dsh-comfyui-md-quote' },
          ...parseMarkdown(block.text).map((inner, innerIndex) => h('p', { key: 'q' + innerIndex, className: 'dsh-comfyui-md-quote-p' },
            ...renderInline(parseInline(inner.text ?? '')))))
      }
      if (block.type === 'list') {
        const items = block.details ?? block.items.map(item => ({ text: item }))
        const children = items.map((entry, itemIndex) => {
          const isTask = entry.checked !== undefined
          const bodyChildren = renderInline(parseInline(entry.text))
          if (Array.isArray(entry.sub) && entry.sub.length > 0) {
            bodyChildren.push(h('ul', { key: 'sub', className: 'dsh-comfyui-md-list dsh-comfyui-md-sublist' },
              ...entry.sub.map((subItem, subIndex) => h('li', { key: subIndex }, ...renderInline(parseInline(subItem))))))
          }
          const kids = []
          if (isTask) kids.push(h('span', { key: 'check', className: 'dsh-comfyui-md-check', 'aria-hidden': true }, entry.checked ? '✓' : ''))
          kids.push(h('span', { key: 'body', className: isTask ? 'dsh-comfyui-md-task-body' : undefined }, ...bodyChildren))
          return h('li', {
            key: itemIndex,
            className: isTask ? 'dsh-comfyui-md-task' : undefined,
            'data-checked': isTask ? String(entry.checked) : undefined,
          }, ...kids)
        })
        return h(block.ordered ? 'ol' : 'ul', { key, className: 'dsh-comfyui-md-list' }, ...children)
      }
      if (block.type === 'table') {
        const align = block.align ?? []
        const alignStyle = colIndex => align[colIndex] ? { textAlign: align[colIndex] } : undefined
        const headRow = h('tr', null, ...block.header.map((cell, cellIndex) =>
          h('th', { key: cellIndex, style: alignStyle(cellIndex) }, ...renderInline(parseInline(cell)))))
        const bodyRows = block.rows.map((row, rowIndex) =>
          h('tr', { key: rowIndex }, ...block.header.map((_, cellIndex) =>
            h('td', { key: cellIndex, style: alignStyle(cellIndex) }, ...renderInline(parseInline(row[cellIndex] ?? ''))))))
        return h('div', { key, className: 'dsh-comfyui-md-table-wrap' },
          h('table', { className: 'dsh-comfyui-md-table' }, h('thead', null, headRow), h('tbody', null, ...bodyRows)))
      }
      return h('p', { key, className: 'dsh-comfyui-md-p' }, ...renderInline(parseInline(block.text)))
    }))
  }

  /**
   * A row's copy control: its label flips for a moment so a click is visible.
   * What it copies is the row's source, not its rendering.
   * @param {{ text: string, t: (key: string) => string }} props - source and locale.
   * @returns {any} the button.
   */
  function CopyRow({ text, t }) {
    const [copied, setCopied] = useState(false)
    return h('button', {
      type: 'button',
      className: 'dsh-comfyui-dock-action',
      'aria-label': copied ? t('copied') : t('copy'),
      onClick: () => {
        void copyText(text).then(ok => {
          if (!ok) return
          setCopied(true)
          setTimeout(() => setCopied(false), 1400)
        })
      },
    }, copied ? t('copied') : t('copy'))
  }
  return { parseInline, parseMarkdown, renderInline, renderMarkdown, copyText, CodeBlock, CopyRow }
}
