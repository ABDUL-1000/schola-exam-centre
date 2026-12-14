import type { PkgExam } from './types'

/** Talking to Schola (only when the centre has internet). */

export class CloudError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message)
  }
}

async function call<T>(serverUrl: string, path: string, init: { method?: string; key?: string; body?: unknown } = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${serverUrl.replace(/\/+$/, '')}${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', ...(init.key ? { Authorization: `Bearer ${init.key}` } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(60_000),
    })
  } catch {
    throw new CloudError("Can't reach Schola. Check this computer's internet connection.")
  }
  const json = (await res.json().catch(() => null)) as { message?: string; data?: T } | null
  if (!res.ok) throw new CloudError(json?.message || `Schola said no (${res.status})`, res.status)
  return json?.data as T
}

export const cloud = {
  register: (serverUrl: string, body: { email: string; password: string; name: string; version: string; hostName: string }) =>
    call<{ key: string; centre: { id: string; name: string }; school: { name: string; logo: string | null }; serverTime: string }>(serverUrl, '/exam-centre/register', { body }),
  me: (serverUrl: string, key: string) => call<{ serverTime: string; school: { name: string; logo: string | null } }>(serverUrl, '/exam-centre/me', { key }),
  exams: (serverUrl: string, key: string) =>
    call<{
      exams: {
        id: string
        title: string
        type: string | null
        allocatedTime: number | null
        class: { id: string; name: string }
        subject: { name: string }
        questionCount: number
        alreadyWritten: number
        supported: boolean
      }[]
    }>(serverUrl, '/exam-centre/exams', { key }),
  package: (serverUrl: string, key: string, examIds: string[]) =>
    call<{
      serverTime: string
      school: { name: string; logo: string | null }
      exams: PkgExam[]
      /** Job applicants come with the exam number and PIN from their invitation email. */
      students: { id: string; fullname: string; regNumber: string | null; classId: string | null; gender: string | null; kind?: string; examNo?: string; pin?: string }[]
      done: { examId: string; studentId: string }[]
      /** Retakes allowed on Schola: the old attempt here is set aside so they can write again. */
      retakes?: { examId: string; studentId: string }[]
    }>(serverUrl, '/exam-centre/package', { key, body: { examIds } }),
  heartbeat: (serverUrl: string, key: string, body: { version: string; hostName: string; status: unknown }) =>
    call<{ ok: boolean; serverTime: string }>(serverUrl, '/exam-centre/heartbeat', { key, body }),
  results: (serverUrl: string, key: string, attempts: unknown[]) =>
    call<{ results: { attemptId: string; status: 'synced' | 'duplicate' | 'failed'; message?: string; score?: number | null }[] }>(serverUrl, '/exam-centre/results', {
      key,
      body: { attempts },
    }),
}
