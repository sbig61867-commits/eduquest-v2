import { isViolation } from '@/lib/proctoring-events'
import { findSimilarPairs, type SimilarityQuestion } from '@/lib/answer-similarity'
import { getTranslations } from 'next-intl/server'
import { apiErr } from '@/lib/api-error'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createAdminClient } from '@supabase/supabase-js'
import { examRoster, isOnExamRoster } from '@/lib/exam-roster'
import { signFileMap, signExamFiles } from '@/lib/exam-files'

function adminClient() {
  return createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
}

// GET /api/exams/results?exam_id=…  — results for one exam (teacher-owned):
// who submitted, their score, grading status, proctoring flags, plus the
// full group roster so the teacher sees who hasn't taken it yet.
export async function GET(request: Request) {
  const tc = await getTranslations('common')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ...(await apiErr('unauthorized')) }, { status: 401 })

  const examId = new URL(request.url).searchParams.get('exam_id')
  if (!examId) return NextResponse.json({ ...(await apiErr('missingExamId')) }, { status: 400 })

  const admin = adminClient()
  const params = new URL(request.url).searchParams
  const studentId = params.get('student_id')
  if (studentId !== null) {
    // The review panel already has the questions. Only the task composer needs them.
    const compose = params.get('compose') === '1'
    const source = admin.from('exams')
    const examQuery = compose
      ? source.select('teacher_id, group_id, course_id, assigned_student_id, questions')
      : source.select('teacher_id, group_id, course_id, assigned_student_id')
    const { data: exam } = await examQuery.eq('id', examId).single()
    if (!exam || exam.teacher_id !== user.id) {
      return NextResponse.json(await apiErr('forbidden'), { status: 403 })
    }
    if (!studentId || !await isOnExamRoster(admin, exam, studentId)) {
      return NextResponse.json(await apiErr('forbidden'), { status: 403 })
    }
    const { data: sub, error } = await admin.from('exam_submissions')
      .select('id, student_id, answers, answer_files, teacher_comment')
      .eq('exam_id', examId).eq('student_id', studentId).eq('status', 'submitted').maybeSingle()
    if (error) return NextResponse.json({}, { status: 500 })
    const results = sub ? [{
      submission_id: sub.id, student_id: sub.student_id, answers: sub.answers ?? {},
      answer_file_urls: compose ? {} : await signFileMap(sub.answer_files, admin),
      teacher_comment: sub.teacher_comment ?? null,
    }] : []
    return NextResponse.json({ results, questions: compose && 'questions' in exam ? exam.questions : undefined }, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  }

  const { data: exam } = await admin
    .from('exams')
    .select('teacher_id, title, questions, group_id, course_id, assigned_student_id, counts_toward_grade, instructions, attachments, groups(name), courses(title)')
    .eq('id', examId)
    .single()
  if (!exam || exam.teacher_id !== user.id) {
    return NextResponse.json({ ...(await apiErr('forbidden')) }, { status: 403 })
  }

  if (params.get('similarity') === '1') {
    if (exam.assigned_student_id) return NextResponse.json({ similarity: [] })
    const roster = await examRoster(admin, exam)
    const names = new Map(roster.map(r => [r.student_id, r.users?.full_name ?? tc('unknown')]))
    const attempts = []
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await admin.from('exam_submissions')
        .select('student_id, answers').eq('exam_id', examId).eq('status', 'submitted')
        .order('id').range(offset, offset + 99)
      if (error || !data) return NextResponse.json({}, { status: 500 })
      for (const row of data) {
        const name = names.get(row.student_id)
        if (name !== undefined) attempts.push({ studentId: row.student_id, name, answers: row.answers ?? {} })
      }
      if (data.length < 100) break
    }
    return NextResponse.json({ similarity: findSimilarPairs((exam.questions ?? []) as SimilarityQuestion[], attempts) })
  }

  const maxScore = ((exam.questions as Array<{ points?: number }>) ?? [])
    .reduce((sum, q) => sum + (q.points ?? 0), 0)
  const [{ data: subs, error }, roster] = await Promise.all([
    admin.from('exam_submissions')
      .select('id, student_id, status, score, max_score, grading_status, submitted_at, proctoring_events')
      .eq('exam_id', examId).eq('status', 'submitted'),
    examRoster(admin, exam),
  ])
  if (error) return NextResponse.json({}, { status: 500 })
  const subByStudent = new Map((subs ?? []).map(s => [s.student_id, s]))

  const results = (roster ?? []).map(r => {
    const u = r.users
    // An attempt that was started but not handed in is not a submission.
    const found = subByStudent.get(r.student_id)
    const s = found?.status === 'submitted' ? found : undefined
    // Only violations count; signals (pasting) and monitoring info (a
    // detector that failed to load, coverage) never flag an attempt.
    const events = ((s?.proctoring_events as Array<{ type?: string }> | null) ?? [])
      .filter(isViolation)
    return {
      student_id: r.student_id,
      submission_id: s?.id ?? null,
      name: u?.full_name ?? tc('unknown'),
      email: u?.email ?? '',
      submitted: !!s,
      score: s?.score ?? null,
      max_score: s?.max_score ?? maxScore,
      grading_status: s?.grading_status ?? null,
      submitted_at: s?.submitted_at ?? null,
      violations: events.length,
    }
  })
  // Submitted first, then by score desc.
  results.sort((a, b) => Number(b.submitted) - Number(a.submitted) || (b.score ?? -1) - (a.score ?? -1))

  const groupName = (exam.groups as unknown as { name: string } | null)?.name
    ?? (exam.courses as unknown as { title: string } | null)?.title
    ?? '·'
  return NextResponse.json({
    title: exam.title, group_name: groupName, max_score: maxScore,
    submitted_count: (subs ?? []).filter(s => s.status === 'submitted').length, roster_count: roster.length,
    // Full questions (incl. correct_answer) so the teacher can view the exam
    // content and review answers — teacher-owned route only.
    questions: exam.questions ?? [],
    // Lets the results link each student to an individual follow-up task.
    group_id: exam.group_id ?? null,
    // Individual follow-up task: what the student was sent.
    individual: !!exam.assigned_student_id,
    counts_toward_grade: exam.counts_toward_grade !== false,
    instructions: exam.instructions ?? null,
    attachment_urls: await signExamFiles(Array.isArray(exam.attachments) ? exam.attachments : [], admin),
    results,
  })
}
