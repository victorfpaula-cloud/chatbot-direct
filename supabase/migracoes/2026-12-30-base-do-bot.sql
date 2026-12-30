-- Base do bot em campos, perguntas que o bot não soube responder e cadastro preenchido pelo dono.
alter table public.chatbot_account_settings add column if not exists base_ficha jsonb not null default '{}'::jsonb;

create table if not exists public.chatbot_perguntas_resolvidas (
  atendimento_id uuid primary key references public.chatbot_atendimentos(id) on delete cascade,
  account_id uuid not null references public.chatbot_accounts(id) on delete cascade,
  criado_em timestamptz not null default now()
);
create index if not exists chatbot_perguntas_resolvidas_conta_idx on public.chatbot_perguntas_resolvidas (account_id);
alter table public.chatbot_perguntas_resolvidas enable row level security;
revoke all on public.chatbot_perguntas_resolvidas from anon, authenticated;

create table if not exists public.chatbot_cadastros (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  nome text not null,
  account_id uuid references public.chatbot_accounts(id) on delete cascade,
  ficha jsonb not null default '{}'::jsonb,
  criado_em timestamptz not null default now(),
  expira_em timestamptz not null default now() + interval '30 days',
  enviado_em timestamptz,
  aplicado_em timestamptz
);
create index if not exists chatbot_cadastros_conta_idx on public.chatbot_cadastros (account_id);
alter table public.chatbot_cadastros enable row level security;
revoke all on public.chatbot_cadastros from anon, authenticated;
