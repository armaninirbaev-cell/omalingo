/**
 * FIRST STEPS tests (assessments.json): four module tests and one final test. A separate format, not lesson_schema.json.
 * Checked here before import; the server repeats the same checks (private.check_assessment).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CONTENT_DIR } from './validate.ts';

export interface AssessmentQuestion {
  id: string; type: string; prompt: { ru?: string; kk?: string };
  options?: Array<{ id: string; text: unknown }>; answer: { option_id?: string; model?: string; accepted_patterns?: string[] };
}
export interface Assessment {
  id: string; status: string; closed_min_ratio: number; open_required: boolean;
  questions: AssessmentQuestion[]; listening_draft?: Array<{ id: string; status: string }>;
}

export function loadAssessments(file = join(CONTENT_DIR, 'assessments.json')): Assessment[] {
  return JSON.parse(readFileSync(file, 'utf8')) as Assessment[];
}

export function checkAssessment(t: Assessment): { id: string; ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const id = typeof t?.id === 'string' ? t.id : '?';
  if (!/^TEST-[A-Z0-9]+-(MODULE-\d{2}|FINAL)$/.test(id)) errors.push('id');
  if (typeof t.closed_min_ratio !== 'number' || t.closed_min_ratio <= 0 || t.closed_min_ratio > 1) errors.push('closed_min_ratio');
  if (typeof t.open_required !== 'boolean') errors.push('open_required');
  const qs = Array.isArray(t.questions) ? t.questions : [];
  if (qs.length < 1 || qs.length > 40) errors.push('questions');
  const seen = new Set<string>();
  for (const q of qs) {
    if (!q.id?.startsWith(`${id}-Q`) || seen.has(q.id)) errors.push(`question id ${q.id}`);
    seen.add(q.id);
    if (!q.prompt?.ru) errors.push(`${q.id}: prompt.ru`);
    if (q.type === 'single_choice') {
      const ids = (q.options ?? []).map((o) => o.id);
      if (ids.length < 2 || ids.length > 8 || new Set(ids).size !== ids.length) errors.push(`${q.id}: options`);
      if (!ids.includes(q.answer?.option_id ?? '')) errors.push(`${q.id}: answer.option_id`);
    } else if (q.type === 'writing' || q.type === 'speaking') {
      if (!q.answer?.model) errors.push(`${q.id}: answer.model`);
    } else errors.push(`${q.id}: unsupported type ${q.type}`);
  }
  return { id, ok: errors.length === 0, errors };
}
