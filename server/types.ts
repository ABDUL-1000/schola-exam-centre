/** What the centre stores (inside the encrypted vault). */

export interface PkgOption {
  id: string
  text: string
  orderIndex: number
  isCorrect: boolean
}
export interface PkgQuestion {
  id: string
  sectionId: string
  text: string
  questionType: string
  answerFormat: string
  allocatedScore: number
  orderIndex: number
  parentQuestionId: string | null
  options: PkgOption[]
}
export interface PkgExam {
  id: string
  title: string
  description: string | null
  instructions: string | null
  type: string | null
  allocatedTime: number | null
  totalScore: number
  publishResults: boolean
  objectiveOnly: boolean
  class: { id: string; name: string }
  subject: { id: string; name: string }
  sections: { id: string; title: string; instructions: string | null; type: string; orderIndex: number }[]
  questions: PkgQuestion[]
}
export interface Student {
  id: string
  fullname: string
  regNumber: string | null
  classId: string | null
  gender: string | null
  /** Short number for exam day (on the PIN slip). */
  examNo: string
  pin: string
}
export interface Answer {
  /** Chosen option id. */
  o?: string
  /** Written answer. */
  t?: string
}
export interface Attempt {
  id: string
  examId: string
  studentId: string
  status: 'writing' | 'submitted'
  /** Real times (the centre's clock corrected to Schola's). */
  startedAt: number
  submittedAt: number | null
  answers: Record<string, Answer>
  focusLosses: number
  extraMin: number
  autoSubmitted: boolean
  /** Where the student wrote: the Schola Exam Kiosk app or a plain browser. */
  client?: 'kiosk' | 'browser'
  score: number | null
  sync: { status: 'synced' | 'duplicate' | 'failed'; message?: string; at: number } | null
}
export interface CentreData {
  serverUrl: string
  centreKey: string
  centreId: string
  centreName: string
  school: { name: string; logo: string | null }
  /** Schola's time minus this computer's time, from the last time we were online. */
  clockOffsetMs: number
  packageAt: number | null
  exams: Record<string, PkgExam>
  /** Exams the invigilator has opened for writing. */
  open: Record<string, boolean>
  students: Record<string, Student>
  nextExamNo: number
  /** "examId:studentId" already written online (can't write again here). */
  done: string[]
  attempts: Record<string, Attempt>
  lastSyncAt: number | null
  lastSyncError: string | null
  /** The code an invigilator types to close the kiosk app on a lab PC. */
  kioskCode?: string
  /** Only the kiosk app may sign in (no plain browsers). */
  kioskOnly?: boolean
}
