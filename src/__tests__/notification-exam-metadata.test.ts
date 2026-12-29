import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const sql = (file: string) => readFileSync('supabase/' + file + '.sql', 'utf8').replaceAll('\r\n', '\n')
const migration = sql('notification_exam_metadata_migration')

it('keeps the bell bounded without reading exam questions or the complete list', () => {
  expect(sql('schema')).toContain(migration.trim())
  expect(migration).not.toMatch(/get_student_exam_list|\.questions\b|jsonb_array_elements/)
  expect(migration).toContain('FROM eligible a ORDER BY a.created_at DESC, a.id LIMIT 8')
  expect(migration).toContain('FROM eligible a WHERE a.id IN (SELECT unnest(candidate_ids) LIMIT 20)')
  expect(migration).toContain('dashboard_internal.bell_exams(ARRAY(SELECT exam_id FROM grades))')
  expect(migration).toContain('e.dashboard_manual')
})

it('uses the dashboard roster restrictions and keeps other roles unchanged', () => {
  const roster = (source: string) => source.slice(source.indexOf('FROM viewer v JOIN'), source.indexOf('  ),', source.indexOf('FROM viewer v JOIN')))
  expect(roster(migration)).toContain('e.assigned_student_id = v.id')
  expect(roster(migration)).toBe(roster(sql('student_dashboard_summary_migration')))
  expect(migration).toContain("u.id = auth.uid() AND u.role = 'student' AND u.is_active")
  expect(migration).toContain('REVOKE ALL ON FUNCTION dashboard_internal.bell_exams(uuid[]) FROM PUBLIC, anon')
  const others = (source: string) => source.split("IF v_role = 'teacher' THEN")[1].split('$fn$;')[0]
  expect(others(migration)).toBe(others(sql('notifications_feed_migration')))
})
