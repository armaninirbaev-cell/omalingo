/**
 * AI tutor Edge Function checks. Requires `supabase functions serve --env-file supabase/functions/.env`
 * with AI_PROVIDER=mock (labelled test mode). Skipped automatically if the function is not being served.
 */
import { createClient } from '@supabase/supabase-js';
import { aiTutorResponse } from '@omalingo/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';

const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const fnUrl = `${st.API_URL}/functions/v1/ai-tutor`;

const served = await fetch(fnUrl, { method: 'OPTIONS' }).then((r) => r.ok).catch(() => false);

describe.skipIf(!served)('AI tutor edge function (mock provider)', () => {
  let token = '';
  beforeAll(async () => {
    const c = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
    const { data } = await c.auth.signUp({ email: `ai.${Date.now()}@test.omalingo.local`, password: 'Secret-pass-123' });
    token = data.session!.access_token;
  });
  afterAll(async () => {
    await admin.from('ai_config').update({ enabled: false, daily_requests_per_user: 20 }).eq('id', true);
  });

  const ask = (message: string, auth = true) => fetch(fnUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: st.ANON_KEY, ...(auth ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ message, language: 'en', mode: 'explain', history: [] }),
  });

  it('rejects unauthenticated calls', async () => {
    const r = await ask('hi', false);
    expect(r.status).toBe(401);
  });

  it('is honestly unavailable while the kill switch is off', async () => {
    await admin.from('ai_config').update({ enabled: false }).eq('id', true);
    const r = aiTutorResponse.parse(await (await ask('hi')).json());
    expect(r).toMatchObject({ status: 'unavailable', reason: 'ai_disabled' });
  });

  it('answers in labelled test mode and enforces the daily limit', async () => {
    await admin.from('ai_config').update({ enabled: true, daily_requests_per_user: 2 }).eq('id', true);
    const a = aiTutorResponse.parse(await (await ask('What is hello?')).json());
    expect(a.status).toBe('ok');
    expect(a.is_test_mode).toBe(true);
    expect(a.reply).toMatch(/TEST MODE|ТЕСТОВЫЙ РЕЖИМ/);
    await ask('second');
    const c = aiTutorResponse.parse(await (await ask('third')).json());
    expect(c.status).toBe('limited');
  });

  it('rejects oversized input', async () => {
    const r = await ask('x'.repeat(700));
    expect(r.status).toBe(400);
  });
});
