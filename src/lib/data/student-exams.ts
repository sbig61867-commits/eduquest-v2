import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The student's exam list — metadata only (PERFORMANCE_CONTRACT.md P3, P10).
 *
 * Every screen that lists a student's exams, homework, quizzes or tasks reads
 * them through here. The rows never carry questions: those reach the browser
 * only from /api/exam/start, once the roster, the window and Safe Exam Browser
 * have been checked and the attempt exists (see exam-delivery.ts).
 *
 * Source: the get_student_exam_list() RPC (supabase/student_exam_list_migration.sql),
 * RLS-scoped through the caller's own session — same rows, same authorization
 * as the old get_student_exams().
 */
export interface StudentExamMeta {
  id: string
  tenant_id: string
  group_id: string | null
  course_id: string | null
  teacher_id: string
  title: string
  duration_minutes: number
  is_published: boolean
  proctoring_enabled: boolean
  starts_at: string | null
  ends_at: string | null
  created_at: string
  group_name: string | null
  course_title: string | null
  type: 'exam' | 'homework'
  lesson_id: string | null
  assigned_student_id: string | null
  source_exam_id: string | null
  instructions: string | null
  /** Private storage paths; pages sign them into attachment_urls. */
  attachments: string[] | null
  counts_toward_grade: boolean | null
  question_count: number
  /** Any question the teacher grades by hand (essay, short answer) — see isScoreVisible. */
  has_manual_questions: boolean
  total_points: number
}

/** A listed exam as a screen hands it to the exam screen (attachments signed). */
export type StudentExam = StudentExamMeta & { attachment_urls?: string[] }

type LessonHomework = Pick<StudentExamMeta, 'id' | 'lesson_id' | 'title' | 'ends_at'> & { submitted: boolean }

// Older deployments only expose the list RPC. Filter its response before
// transfer and check submissions only for the homework on this page.
async function legacyHomework(db: SupabaseClient, ids: string[], studentId: string, offset: number) {
  const { data, error } = await db.rpc('get_student_exam_list')
    .select('id, lesson_id, title, ends_at').eq('type', 'homework').in('lesson_id', ids)
    .order('created_at', { ascending: false }).order('id').range(offset, offset + 100)
  if (error || !Array.isArray(data) || !data.length) return { data, error }
  const submissions = await db.from('exam_submissions').select('exam_id')
    .eq('student_id', studentId).in('exam_id', data.map((row: { id: string }) => row.id)).limit(101)
  const done = new Set(submissions.data?.map(s => s.exam_id))
  return { data: data.map((row: { id: string }) => ({ ...row, submitted: done.has(row.id) })), error: submissions.error }
}

export async function loadLessonHomework(db: SupabaseClient, ids: string[], studentId: string) {
  const lessons = new Set(ids)
  const result = new Map<string, LessonHomework[]>()
  if (!lessons.size) return result
  if (lessons.size > 50) throw new Error('Expected one lesson page')
  const seen = new Set<string>()
  let legacy = false
  // The extra row signals another page without a separate count.
  for (let offset = 0; ; offset += 100) {
    const response = legacy ? null : await db.rpc('get_student_lesson_homework', {
      lesson_ids: [...lessons], page_offset: offset,
    })
    if (offset === 0 && response?.error?.code === 'PGRST202') legacy = true
    const { data, error } = legacy ? await legacyHomework(db, [...lessons], studentId, offset) : response!
    if (error || !Array.isArray(data)) throw new Error('Could not load lesson homework')
    for (const hw of data.slice(0, 100) as LessonHomework[]) {
      if (!hw.lesson_id || !lessons.has(hw.lesson_id) || seen.has(hw.id)) {
        throw new Error('Unexpected lesson homework page')
      }
      seen.add(hw.id)
      const bucket = result.get(hw.lesson_id) ?? []
      bucket.push(hw)
      result.set(hw.lesson_id, bucket)
    }
    if (data.length <= 100) return result
  }
}

export async function loadStudentExamList(
  db: SupabaseClient,
): Promise<{ data: StudentExamMeta[]; error: { message: string } | null }> {
  const { data, error } = await db.rpc('get_student_exam_list')
  if (error) return { data: [], error }
  return {
    data: ((data ?? []) as StudentExamMeta[]).map(r => ({ ...r, total_points: Number(r.total_points) || 0 })),
    error: null,
  }
}

/** Small consumers select their fields before transfer, retaining the roster RPC. */
export async function loadExamPreview(db: SupabaseClient, surface: 'quick' | 'assistant' | 'chat') {
  const limit = { quick: 5, assistant: 50, chat: 20 }[surface]
  const preview = await db.rpc('get_student_exam_preview', { requested_limit: limit })
  const fields = 'id, title, type, is_published, starts_at, ends_at, lesson_id'
  const { data, error } = preview.error?.code === 'PGRST202'
    ? await db.rpc('get_student_exam_list')
      .select(surface === 'chat' ? fields + ', has_manual_questions' : fields)
      .eq('is_published', true).limit(limit)
    : preview
  if (error) return { data: [], error }
  return { data: (data ?? []) as unknown as Pick<StudentExamMeta,
    'id' | 'title' | 'type' | 'is_published' | 'starts_at' | 'ends_at' | 'lesson_id'>[], error: null }
}

interface ExamStatus {
  status?: string
  exam_id: string
  grading_status: string
  score: number | null
  max_score: number | null
  teacher_comment?: string | null
}

export async function loadExamStatuses(db: SupabaseClient, studentId: string) {
  async function read(table: 'exam_submissions' | 'exam_retake_permissions') {
    const rows = new Map<string, ExamStatus>()
    let comments = true
    for (;;) {
      const columns = table === 'exam_retake_permissions' ? 'exam_id'
        : comments ? 'exam_id, status, score, max_score, grading_status, teacher_comment'
          : 'exam_id, status, score, max_score, grading_status'
      const { data, error, count } = await db.from(table).select(columns, { count: 'exact' })
        .eq('student_id', studentId).order('exam_id').range(rows.size, rows.size + 499)
      if (comments && table === 'exam_submissions' && error?.code === '42703' && error.message.includes('teacher_comment')) {
        comments = false
        continue
      }
      if (error || !data || count === null) throw new Error('Could not verify exam status')
      for (const row of data as unknown as ExamStatus[]) {
        if (!row.exam_id || rows.has(row.exam_id)) throw new Error('Inconsistent exam status')
        rows.set(row.exam_id, row)
      }
      if (rows.size === count) return rows
      if (!data.length || rows.size > count) throw new Error('Incomplete exam status')
    }
  }
  const [submitted, retakes] = await Promise.all([read('exam_submissions'), read('exam_retake_permissions')])
  for (const [id, row] of submitted) {
    if (row.status === 'in_progress') submitted.delete(id)
  }
  return { submitted, retakes }
}

export type PlayableExam = Pick<StudentExam, 'id' | 'title' | 'type' | 'duration_minutes' |
  'assigned_student_id' | 'instructions' | 'ends_at' | 'question_count' | 'proctoring_enabled' | 'attachment_urls'>

type Card = Pick<StudentExamMeta, 'id' | 'title' | 'type' | 'duration_minutes' |
  'assigned_student_id' | 'group_name' | 'course_title'> & (
    { state: 'completed' } & Partial<ExamStatus> |
    { state: 'available' | 'retake' } & PlayableExam & Pick<StudentExamMeta, 'attachments'>
  )

export async function loadExamCards(db: SupabaseClient) {
  const cards: Card[] = []
  const seen = new Set<string>()
  for (;;) {
    const { data, error } = await db.rpc('get_student_exam_cards', { page_offset: cards.length })
    if (error?.code === 'PGRST202' && !cards.length) return null
    if (error || !Array.isArray(data)) throw new Error('Could not verify exam cards')
    for (const card of data.slice(0, 100) as Card[]) {
      if (!card.id || seen.has(card.id) || !['available', 'retake', 'completed'].includes(card.state)) {
        throw new Error('Inconsistent exam cards')
      }
      seen.add(card.id)
      cards.push(card)
    }
    if (data.length <= 100) return cards
  }
}
