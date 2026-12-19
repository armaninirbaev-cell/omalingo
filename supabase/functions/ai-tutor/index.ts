// Supabase Edge Function: AI tutor proxy (spec §7, §16 "ai_session").
// Flow: verify JWT → validate input → reserve quota (server-side limits + budget kill switch)
//       → call provider with timeout → record usage → reply. Conversation text is NOT stored.
// Lesson mode (D44): the server loads the learner-safe intro of a lesson the learner opened; paused during a test.
// The Anthropic SDK is loaded only when that provider is configured (mock mode starts without npm downloads).
import { type AnthropicMessagesClient, type LessonContext, providerFromEnv } from './providers.ts';
import { parseTutorRequest } from './validate.ts';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, 'content-type': 'application/json' } });

const URL_ = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

async function rest(path: string, key: string, auth: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}${path}`, {
    ...init,
    headers: { apikey: key, authorization: auth, 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
  if (!r.ok) throw new Error(`rest_${r.status}`);
  return r.json();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { status: 'error', is_test_mode: false, reason: 'method_not_allowed' });

  // 1. Authenticate the caller with their own JWT.
  const authHeader = req.headers.get('authorization') ?? '';
  const user = await rest('/auth/v1/user', ANON, authHeader).catch(() => null) as { id?: string } | null;
  if (!user?.id) return json(401, { status: 'error', is_test_mode: false, reason: 'not_authenticated' });
  const uid = user.id;

  // 2. Validate input.
  const parsed = parseTutorRequest(await req.json().catch(() => null));
  if (!parsed.ok) return json(400, { status: 'error', is_test_mode: false, reason: 'invalid_input' });
  const { message, language, history, lessonId } = parsed.value;

  // 3. Server-side context with the learner's own rights: settings, running test, lesson intro (no answers).
  let lctx: { ui_locale: string; style: 'classic' | 'fun' | 'focus'; assessment_running: boolean; lesson: { cefr: string | null; content: LessonContext } | null };
  try {
    lctx = await rest('/rest/v1/rpc/ai_lesson_context', ANON, authHeader, { method: 'POST', body: JSON.stringify({ p_lesson_id: lessonId }) });
  } catch {
    return json(200, { status: 'error', is_test_mode: false, reason: 'lesson_not_available' });
  }
  if (lctx.assessment_running) return json(200, { status: 'unavailable', is_test_mode: false, reason: 'assessment_in_progress' });

  // 4. Provider must be configured; otherwise be honest.
  const anthropicKey = Deno.env.get('AI_PROVIDER') === 'anthropic' ? Deno.env.get('ANTHROPIC_API_KEY') : undefined;
  const Anthropic = anthropicKey ? (await import('npm:@anthropic-ai/sdk@1.23.0')).default : null;
  const cfg = providerFromEnv((k) => Deno.env.get(k),
    Anthropic ? (apiKey) => new Anthropic({ apiKey, maxRetries: 1 }) satisfies AnthropicMessagesClient : undefined);
  if (!cfg.ok) return json(200, { status: 'unavailable', is_test_mode: false, reason: cfg.reason });

  // 5. Reserve quota on the server (per-user daily limit, input size, global budget, kill switch).
  const svc = `Bearer ${SERVICE}`;
  let quota: { allowed: boolean; reason?: string; used?: number; limit?: number };
  try {
    quota = await rest('/rest/v1/rpc/ai_reserve_request', SERVICE, svc, {
      method: 'POST', body: JSON.stringify({ p_user: uid, p_input_chars: message.length }),
    });
  } catch {
    return json(200, { status: 'error', is_test_mode: false, reason: 'quota_check_failed' });
  }
  if (!quota.allowed) {
    const status = quota.reason === 'daily_limit' ? 'limited' : 'unavailable';
    return json(200, { status, is_test_mode: false, reason: quota.reason, limit: quota.limit, used: quota.limit });
  }

  // 6. Level of the learned language (RLS: own row).
  const lps = await rest(`/rest/v1/language_profiles?select=cefr&language_code=eq.${encodeURIComponent(language)}`, ANON, authHeader)
    .catch(() => []) as Array<{ cefr: string | null }>;

  // 7. Call provider with a timeout.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const r = await cfg.provider.reply(
      { language, uiLocale: lctx.ui_locale, cefr: lps[0]?.cefr ?? null, style: lctx.style,
        lesson: lctx.lesson ? { ...lctx.lesson.content, cefr: lctx.lesson.cefr } : null }, history, message, ctrl.signal);
    await rest('/rest/v1/rpc/ai_record_usage', SERVICE, svc, {
      method: 'POST', body: JSON.stringify({ p_user: uid, p_in: r.inputTokens, p_out: r.outputTokens, p_cost_micros: r.costMicros }),
    }).catch(() => undefined);
    // No XP, coins or progress are ever written here: the mentor only answers.
    return json(200, { status: 'ok', reply: r.reply, is_test_mode: r.isTestMode, used: quota.used, limit: quota.limit,
                       lesson_title: lctx.lesson ? (lctx.lesson.content.title?.en ?? null) : null });
  } catch (e) {
    console.error('ai_provider_failed', cfg.provider.name, e instanceof Error ? e.message : 'unknown'); // never log user text
    return json(200, { status: 'unavailable', is_test_mode: false, reason: 'provider_failed' });
  } finally {
    clearTimeout(timer);
  }
});
