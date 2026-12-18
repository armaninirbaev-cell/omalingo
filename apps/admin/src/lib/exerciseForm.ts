import { EXERCISE_TYPES, type ExerciseType, promptSchemaByType, SKILLS, type Skill, SUPPORTED_EXERCISE_TYPES } from '@omalingo/domain';

export interface ExerciseFormInput {
  type: string;
  skill: string;
  question: string;
  options: string;      // one per line: "a|Hello"
  tokens: string;       // space separated
  audioText: string;
  audioLang: string;
  placeholder: string;
  hint: string;
  answers: string;      // one accepted answer per line
  explanation: string;
}

export type BuiltExercise = {
  type: ExerciseType; skill: Skill; prompt: Record<string, unknown>; hint: string | null;
  acceptedAnswers: string[]; explanation: string | null;
};

const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);

/** Turns the editor form into a validated prompt + answer key. Errors are human-readable (shown to editors). */
export function buildExercise(f: ExerciseFormInput): { ok: true; value: BuiltExercise } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!(EXERCISE_TYPES as readonly string[]).includes(f.type)) errors.push('Unknown exercise type');
  if (!(SKILLS as readonly string[]).includes(f.skill)) errors.push('Unknown skill');
  const type = f.type as ExerciseType;
  if (!SUPPORTED_EXERCISE_TYPES.includes(type)) errors.push(`Type "${f.type}" cannot be published yet (needs a real speech integration)`);
  const accepted = lines(f.answers);
  if (accepted.length === 0) errors.push('At least one accepted answer is required');

  let prompt: Record<string, unknown> = { question: f.question.trim() };
  if (type === 'multiple_choice' || type === 'listening_choice') {
    const options = lines(f.options).map((l) => {
      const [id, ...rest] = l.split('|');
      return { id: (id ?? '').trim(), text: rest.join('|').trim() };
    });
    prompt = { ...prompt, options };
    if (type === 'listening_choice') prompt = { ...prompt, audio_text: f.audioText.trim(), audio_lang: f.audioLang.trim() || 'en-US' };
    const ids = new Set(options.map((o) => o.id));
    if (ids.size !== options.length) errors.push('Option ids must be unique');
    for (const a of accepted) if (!ids.has(a)) errors.push(`Accepted answer "${a}" must be an option id`);
  } else if (type === 'word_order') {
    prompt = { ...prompt, tokens: f.tokens.split(/\s+/).filter(Boolean) };
    const tokens = (prompt.tokens as string[]).slice().sort().join(' ');
    for (const a of accepted) {
      if (a.split(/\s+/).slice().sort().join(' ') !== tokens) errors.push(`Answer "${a}" must use exactly the given tokens`);
    }
  } else if (type === 'text_input') {
    if (f.placeholder.trim()) prompt = { ...prompt, placeholder: f.placeholder.trim() };
  }

  if (errors.length === 0) {
    const schema = promptSchemaByType[type];
    const parsed = schema.safeParse(prompt);
    if (!parsed.success) errors.push(...parsed.error.issues.map((i) => `${i.path.join('.') || 'prompt'}: ${i.message}`));
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: { type, skill: f.skill as Skill, prompt, hint: f.hint.trim() || null, acceptedAnswers: accepted, explanation: f.explanation.trim() || null },
  };
}

/** Inverse: fill the form from stored data (for editing). */
export function toForm(e: { type: string; skill: string; prompt: Record<string, unknown>; hint: string | null }, answers: string[], explanation: string | null): ExerciseFormInput {
  const p = e.prompt as { question?: string; options?: Array<{ id: string; text: string }>; tokens?: string[]; audio_text?: string; audio_lang?: string; placeholder?: string };
  return {
    type: e.type, skill: e.skill, question: p.question ?? '',
    options: (p.options ?? []).map((o) => `${o.id}|${o.text}`).join('\n'),
    tokens: (p.tokens ?? []).join(' '), audioText: p.audio_text ?? '', audioLang: p.audio_lang ?? 'en-US',
    placeholder: p.placeholder ?? '', hint: e.hint ?? '', answers: answers.join('\n'), explanation: explanation ?? '',
  };
}
