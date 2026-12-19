// Supabase Edge Function: AI tutor proxy (spec §7, §16 "ai_session").
// Flow: verify JWT → validate input → reserve quota (server-side limits + budget kill switch)
//       → call provider with timeout → record usage → reply. Conversation text is NOT stored.
// Dependency-free on purpose (plain fetch to Supabase Auth/REST) to keep cold starts small.
import Anthropic from 'npm:@anthropic-ai/sdk@1.23.0';

import { type AnthropicMessagesClient, providerFromEnv } from './providers.ts';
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
  const { message, language, history } = parsed.value;

  // 3. Provider must be configured; otherwise be honest.
  const cfg = providerFromEnv((k) => Deno.env.get(k),
    (apiKey) => new Anthropic({ apiKey, maxRetries: 1 }) satisfies AnthropicMessagesClient);
  if (!cfg.ok) return json(200, { status: 'unavailable', is_test_mode: false, reason: cfg.reason });

  // 4. Reserve quota on the server (per-user daily limit, input size, global budget, kill switch).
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

  // 5. Context with the user's own rights (RLS): interface locale + level of the learned language.
  const profiles = await rest(`/rest/v1/profiles?select=ui_locale&id=eq.${uid}`, ANON, authHeader).catch(() => []) as Array<{ ui_locale: string }>;
  const lps = await rest(`/rest/v1/language_profiles?select=cefr&language_code=eq.${encodeURIComponent(language)}`, ANON, authHeader)
    .catch(() => []) as Array<{ cefr: string | null }>;

  // 6. Call provider with a timeout.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const r = await cfg.provider.reply(
      { language, uiLocale: profiles[0]?.ui_locale ?? 'en', cefr: lps[0]?.cefr ?? null }, history, message, ctrl.signal);
    await rest('/rest/v1/rpc/ai_record_usage', SERVICE, svc, {
      method: 'POST', body: JSON.stringify({ p_user: uid, p_in: r.inputTokens, p_out: r.outputTokens, p_cost_micros: r.costMicros }),
    }).catch(() => undefined);
    return json(200, { status: 'ok', reply: r.reply, is_test_mode: r.isTestMode, used: quota.used, limit: quota.limit });
  } catch (e) {
    console.error('ai_provider_failed', cfg.provider.name, e instanceof Error ? e.message : 'unknown'); // never log user text
    return json(200, { status: 'unavailable', is_test_mode: false, reason: 'provider_failed' });
  } finally {
    clearTimeout(timer);
  }
});
