-- Switch for self-service activation (docs/SELF_ACTIVATION.md), read by the member-api Edge Function.
-- Anything except 'true' means off. member_settings is readable by service_role only, so browsers cannot see or change it.
insert into public.member_settings (key, value, description) values
  ('self_activation_enabled', 'false', 'true = buyers can set their first password with purchase email + Gumroad license key')
on conflict (key) do nothing;
