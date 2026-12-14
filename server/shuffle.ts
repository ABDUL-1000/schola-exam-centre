import { createHash } from 'node:crypto'

/* Same as Schola's (edumasterBackend utils/exam-shuffle.ts), so the order logic matches. */
/**
 * Per-student order of an exam's questions and options. The order comes from a seed
 * (the student and the exam), so the same student always sees the same order (after
 * a refresh, on another device) and two students sitting side by side rarely match.
 */

function rng(seed: string) {
  let a = createHash("sha256").update(seed).digest().readUInt32BE(0)
  return () => {
    // mulberry32
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function seededShuffle<T>(items: T[], seed: string): T[] {
  const out = [...items]
  const r = rng(seed)
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    const t = out[i]
    out[i] = out[j]
    out[j] = t
  }
  return out
}

type Q = { id: string; parentQuestionId?: string | null; questionType?: string; orderIndex: number; options?: Array<{ orderIndex: number }> }

/** True/False keeps its order; other questions with options can be shuffled. */
const SHUFFLE_OPTIONS_OF = (q: Q) => q.questionType !== "TRUE_FALSE" && (q.options?.length ?? 0) > 1

/**
 * Shuffle one section's questions. A passage and its questions stay together (the
 * group moves as one, its questions keep their order). orderIndex is rewritten so
 * clients that sort by it see the new order too.
 */
export function shuffleQuestions<T extends Q>(questions: T[], seed: string, opts: { questions: boolean; options: boolean }): T[] {
  const children = new Map<string, T[]>()
  const top: T[] = []
  const ids = new Set(questions.map((q) => q.id))
  for (const q of questions) {
    if (q.parentQuestionId && ids.has(q.parentQuestionId)) children.set(q.parentQuestionId, [...(children.get(q.parentQuestionId) ?? []), q])
    else top.push(q)
  }
  const order = opts.questions ? seededShuffle(top, `${seed}:q`) : top
  const flat = order.flatMap((q) => [q, ...(children.get(q.id) ?? [])])
  return flat.map((q, i) => {
    const options =
      opts.options && SHUFFLE_OPTIONS_OF(q) && q.options
        ? seededShuffle(q.options, `${seed}:o:${q.id}`).map((o, j) => ({ ...o, orderIndex: j }))
        : q.options
    return { ...q, orderIndex: i, ...(options ? { options } : {}) }
  })
}
