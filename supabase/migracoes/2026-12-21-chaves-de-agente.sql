-- Chaves de acesso para agentes (MCP "Muse"). Só o hash SHA-256 da chave fica guardado; a chave
-- inteira aparece uma única vez, na criação. Prefixo "chatbot_" pra não colidir com agent_api_keys
-- (agendador-stories), que vive no mesmo projeto Supabase.
create table if not exists public.chatbot_agent_keys (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  prefixo text not null,
  key_hash text not null unique,
  escopo text not null default 'leitura' check (escopo in ('leitura','total')),
  criada_em timestamptz not null default now(),
  ultimo_uso timestamptz,
  revogada_em timestamptz
);
create table if not exists public.chatbot_agent_log (
  id bigint generated always as identity primary key,
  key_id uuid references public.chatbot_agent_keys(id) on delete set null,
  chave_nome text,
  ferramenta text not null,
  resumo text,
  ok boolean not null default true,
  criada_em timestamptz not null default now()
);
create index if not exists chatbot_agent_log_criada_idx on public.chatbot_agent_log (criada_em desc);
alter table public.chatbot_agent_keys enable row level security;
alter table public.chatbot_agent_log enable row level security;
