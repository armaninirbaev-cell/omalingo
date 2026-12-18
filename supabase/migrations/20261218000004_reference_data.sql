-- Reference data needed in every environment.
-- Numbers marked is_placeholder / economy_config notes are PROPOSED, not approved (spec §21).

insert into public.languages(code, name_native, name_en, status, sort_order) values
  ('en', 'English', 'English', 'available', 1),
  ('es', 'Español', 'Spanish', 'coming_soon', 2),
  ('pt-BR', 'Português (Brasil)', 'Portuguese (Brazil)', 'coming_soon', 3),
  ('id', 'Bahasa Indonesia', 'Indonesian', 'coming_soon', 4),
  ('kk', 'Қазақша', 'Kazakh', 'coming_soon', 5),
  ('ru', 'Русский', 'Russian', 'coming_soon', 6);

insert into public.worlds(code, sort_order, theme_key) values
  ('NOVA', 1, 'world.NOVA.theme'),
  ('LEXORA', 2, 'world.LEXORA.theme'),
  ('SONARA', 3, 'world.SONARA.theme'),
  ('VERBIA', 4, 'world.VERBIA.theme'),
  ('DIALOGA', 5, 'world.DIALOGA.theme'),
  ('VIVORA', 6, 'world.VIVORA.theme'),
  ('FLUENTA', 7, 'world.FLUENTA.theme'),
  ('OMNIA', 8, 'world.OMNIA.theme');

-- PLACEHOLDER thresholds (spec §5: exact thresholds are OPEN).
-- GUARDIAN/LEGEND are not reachable in MVP: no verified CEFR assessment and no speaking evaluation yet.
insert into public.evolution_rules(stage, sort_order, min_account_xp, min_lessons_completed, min_longest_streak,
  min_language_profiles, requires_verified_b1, reachable, is_placeholder) values
  ('CUB',      1,    0,  0,  0, 1, false, true,  true),
  ('SCOUT',    2,   30,  3,  0, 1, false, true,  true),
  ('EXPLORER', 3,  300, 15,  7, 1, false, true,  true),
  ('VOYAGER',  4, 1000, 30, 14, 2, false, true,  true),
  ('GUARDIAN', 5, 3000, 60, 30, 1, true,  false, true),
  ('LEGEND',   6, 9000, 150, 60, 2, true, false, true);

insert into public.economy_config(key, int_value, note) values
  ('pass_threshold_pct', 60, 'PROPOSED: minimum % correct to pass a lesson'),
  ('repeat_lesson_xp', 2, 'PROPOSED: XP for re-passing an already completed lesson; coins = 0');

insert into public.mission_defs(code, title_key, metric, target, xp_reward, coin_reward, sort_order) values
  ('daily_one_lesson', 'missions.daily_one_lesson', 'lessons_completed', 1, 5, 5, 1),
  ('daily_three_lessons', 'missions.daily_three_lessons', 'lessons_completed', 3, 10, 10, 2),
  ('daily_perfect', 'missions.daily_perfect', 'perfect_lessons', 1, 5, 10, 3);

-- AI is OFF by default (budget kill switch). Enable explicitly per environment.
insert into public.ai_config(id, enabled, daily_requests_per_user, max_input_chars, global_daily_budget_micros)
values (true, false, 20, 600, 0);
