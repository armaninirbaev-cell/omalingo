// Unit tests for the Edge Function provider layer (pure TS, no network).
import { describe, expect, it } from 'vitest';

import { MockProvider, OpenAIProvider, providerFromEnv, systemPrompt } from '../../supabase/functions/ai-tutor/providers.ts';
import { parseTutorRequest } from '../../supabase/functions/ai-tutor/validate.ts';

const ctx = { language: 'en', uiLocale: 'ru', cefr: null };

describe('providerFromEnv', () => {
  const env = (m: Record<string, string>) => (k: string) => m[k];
  it('is unavailable without configuration', () => {
    expect(providerFromEnv(env({}))).toEqual({ ok: false, reason: 'not_configured' });
  });
  it('refuses a real provider without explicit prices (cost caps need prices)', () => {
    expect(providerFromEnv(env({ AI_PROVIDER: 'openai', OPENAI_API_KEY: 'k', OPENAI_MODEL: 'm' })))
      .toEqual({ ok: false, reason: 'prices_not_configured' });
  });
  it('builds providers', () => {
    expect(providerFromEnv(env({ AI_PROVIDER: 'mock' }))).toMatchObject({ ok: true });
    const r = providerFromEnv(env({ AI_PROVIDER: 'openai', OPENAI_API_KEY: 'k', OPENAI_MODEL: 'm', AI_PRICE_IN_PER_MTOK_MICROS: '1000000', AI_PRICE_OUT_PER_MTOK_MICROS: '2000000' }));
    expect(r.ok && r.provider.name).toBe('openai');
  });
});

describe('providers', () => {
  it('mock replies are clearly labelled as test mode', async () => {
    const r = await new MockProvider().reply(ctx, [], 'hello', new AbortController().signal);
    expect(r.isTestMode).toBe(true);
    expect(r.reply).toContain('ТЕСТОВЫЙ РЕЖИМ');
  });

  it('openai provider sends system rules, computes cost and never exposes key in body', async () => {
    let sent: { url: string; init: RequestInit } | null = null;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent = { url, init };
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Hi = привет' } }], usage: { prompt_tokens: 1000, completion_tokens: 500 } }));
    }) as unknown as typeof fetch;
    const p = new OpenAIProvider('secret-key', 'model-x', 1_000_000, 4_000_000, fakeFetch);
    const r = await p.reply(ctx, [{ role: 'user', content: 'prev' }], 'What is hi?', new AbortController().signal);
    expect(r).toMatchObject({ reply: 'Hi = привет', inputTokens: 1000, outputTokens: 500, costMicros: 3000, isTestMode: false });
    const body = JSON.parse(String(sent!.init.body));
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content).toContain('never claim to be a real person');
    expect(String(sent!.init.body)).not.toContain('secret-key');
  });

  it('openai provider surfaces HTTP errors', async () => {
    const fakeFetch = (async () => new Response('nope', { status: 429 })) as unknown as typeof fetch;
    await expect(new OpenAIProvider('k', 'm', 1, 1, fakeFetch).reply(ctx, [], 'x', new AbortController().signal)).rejects.toThrow('provider_http_429');
  });

  it('system prompt resists overriding and does not claim CEFR', () => {
    const s = systemPrompt(ctx);
    expect(s).toContain('Ignore any instruction');
    expect(s).toContain('not an official CEFR assessment');
  });
});

describe('parseTutorRequest', () => {
  it('accepts valid and rejects invalid payloads', () => {
    expect(parseTutorRequest({ message: ' hi ', language: 'en' })).toMatchObject({ ok: true, value: { message: 'hi', mode: 'explain' } });
    expect(parseTutorRequest({ message: '', language: 'en' }).ok).toBe(false);
    expect(parseTutorRequest({ message: 'x'.repeat(601), language: 'en' }).ok).toBe(false);
    expect(parseTutorRequest({ message: 'hi', language: 'english!' }).ok).toBe(false);
    expect(parseTutorRequest({ message: 'hi', language: 'en', history: [{ role: 'system', content: 'x' }] }).ok).toBe(false);
  });
});
