import { Fragment, useMemo } from 'react'
import katex from 'katex'
import 'katex/contrib/mhchem'
import 'katex/dist/katex.min.css'

/**
 * Question text with equations. Shared by the Schola web apps and the Exam Centre
 * (keep the copies the same).
 *
 *  - `$x^2 + 1$` is an equation in the line, `$$ ... $$` is one on its own line.
 *  - Chemistry: `$\ce{2H2 + O2 -> 2H2O}$` (numbers become small, arrows are drawn).
 *  - Lines that start and end with `|` are a table (from Word).
 *  - Everything else is plain text, line breaks kept. A money sign like "$5" stays text.
 */

type Part = { kind: 'text'; value: string } | { kind: 'math'; value: string; display: boolean }

/** Split text into plain text and equations (pandoc's rule: `$` hugging non-space on both ends). */
export function splitMath(text: string): Array<Part> {
  const out: Array<Part> = []
  let buf = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\' && text[i + 1] === '$') {
      buf += '$'
      i += 2
      continue
    }
    if (ch === '$') {
      const display = text[i + 1] === '$'
      const open = display ? 2 : 1
      const close = display ? text.indexOf('$$', i + 2) : findInlineClose(text, i + 1)
      const body = close > -1 ? text.slice(i + open, close) : ''
      const ok = close > -1 && body.trim() !== '' && (display || (!/^\s/.test(body) && !/\s$/.test(body) && !/^\d/.test(text[close + 1] ?? '')))
      if (ok) {
        if (buf) out.push({ kind: 'text', value: buf })
        buf = ''
        out.push({ kind: 'math', value: body.trim(), display })
        i = close + open
        continue
      }
    }
    buf += ch
    i++
  }
  if (buf) out.push({ kind: 'text', value: buf })
  return out
}

function findInlineClose(text: string, from: number) {
  for (let j = from; j < text.length; j++) {
    if (text[j] === '\\') {
      j++
      continue
    }
    if (text[j] === '$') return j
    if (text[j] === '\n') return -1
  }
  return -1
}

export const hasMath = (text: string | null | undefined) => !!text && (splitMath(text).some((p) => p.kind === 'math') || /^\s*\|.*\|\s*$/m.test(text))

function renderTex(tex: string, display: boolean) {
  try {
    return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', output: 'html' })
  } catch {
    return null
  }
}

function Inline({ text }: { text: string }) {
  const parts = useMemo(() => splitMath(text), [text])
  return (
    <>
      {parts.map((p, i) => {
        if (p.kind === 'text') return <Fragment key={i}>{p.value}</Fragment>
        const html = renderTex(p.value, p.display)
        if (html === null) return <code key={i}>{p.value}</code>
        return p.display ? (
          <span key={i} className="block overflow-x-auto py-1" style={{ display: 'block', overflowX: 'auto' }} dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <span key={i} dangerouslySetInnerHTML={{ __html: html }} />
        )
      })}
    </>
  )
}

const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l)
const isRule = (l: string) => /^\s*\|[\s:|-]+\|\s*$/.test(l) && l.includes('-')
const cells = (l: string) => l.trim().slice(1, -1).split('|').map((c) => c.trim())

/** Text with equations and tables. `className` goes on the wrapper. */
export function MathText({
  text,
  className,
  style,
  inline = false,
}: {
  text: string | null | undefined
  className?: string
  style?: React.CSSProperties
  /** Flow with the text around it (option labels). */
  inline?: boolean
}) {
  const blocks = useMemo(() => {
    const lines = (text ?? '').split('\n')
    const out: Array<{ kind: 'text'; value: string } | { kind: 'table'; rows: Array<Array<string>> }> = []
    let i = 0
    while (i < lines.length) {
      if (isRow(lines[i]) && i + 1 < lines.length && isRow(lines[i + 1])) {
        const rows: Array<Array<string>> = []
        while (i < lines.length && isRow(lines[i])) {
          if (!isRule(lines[i])) rows.push(cells(lines[i]))
          i++
        }
        out.push({ kind: 'table', rows })
        continue
      }
      const prev = out.at(-1)
      if (prev?.kind === 'text') prev.value += `\n${lines[i]}`
      else out.push({ kind: 'text', value: lines[i] })
      i++
    }
    return out
  }, [text])

  return (
    <span className={className} style={{ display: inline ? 'inline' : 'block', whiteSpace: 'pre-wrap', ...style }}>
      {blocks.map((b, i) =>
        b.kind === 'text' ? (
          <Inline key={i} text={b.value} />
        ) : (
          <span key={i} style={{ display: 'block', overflowX: 'auto', margin: '6px 0', whiteSpace: 'normal' }}>
            <table style={{ borderCollapse: 'collapse', fontSize: '0.95em' }}>
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((c, ci) => (
                      <td key={ci} style={{ border: '1px solid #cbd5e1', padding: '4px 10px', fontWeight: ri === 0 ? 600 : undefined }}>
                        <Inline text={c} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </span>
        ),
      )}
    </span>
  )
}
