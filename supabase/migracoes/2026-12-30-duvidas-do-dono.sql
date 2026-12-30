-- Dúvidas que o dono responde por um link. Nada vai para o bot sem aprovação no painel.
create table if not exists public.chatbot_duvidas_link (
  account_id uuid primary key references public.chatbot_accounts(id) on delete cascade,
  token text not null unique,
  expira_em timestamptz not null
);
alter table public.chatbot_duvidas_link enable row level security;
revoke all on public.chatbot_duvidas_link from anon, authenticated;

create table if not exists public.chatbot_duvidas_dono (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.chatbot_accounts(id) on delete cascade,
  pergunta text not null,
  atendimento_ids uuid[] not null default '{}',
  resposta text,
  revisao jsonb,
  criado_em timestamptz not null default now(),
  respondida_em timestamptz,
  encerrada_em timestamptz
);
create index if not exists chatbot_duvidas_dono_conta_idx on public.chatbot_duvidas_dono (account_id) where encerrada_em is null;
alter table public.chatbot_duvidas_dono enable row level security;
revoke all on public.chatbot_duvidas_dono from anon, authenticated;
