-- Proteção dos dados de reserva (pedido do dono, dezembro/2026): nenhuma reserva excluída pode se
-- perder. Antes de qualquer DELETE em chatbot_reservations (exclusão pela equipe, pelo cliente, ou
-- em cascata ao apagar uma conta), a linha inteira é copiada para chatbot_reservas_arquivo.
--
-- Desenho:
--  * Guarda a linha como jsonb (to_jsonb(old)), então continua funcionando se novas colunas forem
--    criadas em chatbot_reservations no futuro.
--  * Sem chave estrangeira para contas, de propósito: o arquivo sobrevive à exclusão da conta.
--  * O gatilho NUNCA bloqueia a exclusão: qualquer falha ao arquivar é ignorada.
--  * RLS ligada, sem policies: só a chave de serviço do app lê e grava (mesmo padrão das demais).
-- Aditivo: não altera nenhuma tabela, coluna ou código existente.

create table if not exists public.chatbot_reservas_arquivo (
  id uuid primary key,
  account_id uuid,
  dados jsonb not null,
  motivo text not null default 'excluida',
  arquivado_em timestamptz not null default now()
);
create index if not exists chatbot_reservas_arquivo_account_idx on public.chatbot_reservas_arquivo (account_id, arquivado_em desc);
alter table public.chatbot_reservas_arquivo enable row level security;
comment on table public.chatbot_reservas_arquivo is 'Cópia de toda reserva excluída de chatbot_reservations (gatilho BEFORE DELETE). Nunca apagar: preserva o histórico de clientes e reservas.';

create or replace function public.chatbot_arquivar_reserva_excluida() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    insert into public.chatbot_reservas_arquivo (id, account_id, dados, motivo)
    values (old.id, old.account_id, to_jsonb(old), 'excluida')
    on conflict (id) do nothing;
  exception when others then
    null; -- arquivar é melhor esforço: nunca pode impedir a exclusão
  end;
  return old;
end $$;

drop trigger if exists chatbot_reservations_arquivar on public.chatbot_reservations;
create trigger chatbot_reservations_arquivar
  before delete on public.chatbot_reservations
  for each row execute function public.chatbot_arquivar_reserva_excluida();
