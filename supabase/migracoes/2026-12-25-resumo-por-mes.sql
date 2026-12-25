-- Resumo que fica: as conversas (chatbot_atendimentos) somem em 30 dias; aqui ficam só os números
-- de cada dia, sem nome, @ nem mensagem de ninguém. Só acrescenta: nada que existe muda.

create table if not exists chatbot_resumo_diario (
  account_id uuid not null references chatbot_accounts(id) on delete cascade,
  dia date not null, -- dia civil de São Paulo
  mensagens integer not null,
  pessoas integer not null,
  -- Quem ainda não tinha aparecido neste mês: a soma dos dias dá as pessoas diferentes do mês.
  pessoas_novas_no_mes integer not null,
  respondidas integer not null,
  sem_resposta integer not null,
  erros integer not null,
  por_ia integer not null,
  por_reserva integer not null,
  por_palavra_chave integer not null,
  por_midia integer not null,
  reservas integer not null,
  reservas_pessoas integer not null,
  criado_em timestamptz not null default now(),
  primary key (account_id, dia)
);

create or replace view chatbot_resumo_mensal with (security_invoker = true) as
select account_id,
       date_trunc('month', dia)::date as mes,
       min(dia) as desde,
       max(dia) as ate,
       sum(pessoas_novas_no_mes)::integer as pessoas,
       sum(mensagens)::integer as mensagens,
       sum(respondidas)::integer as respondidas,
       sum(sem_resposta)::integer as sem_resposta,
       sum(erros)::integer as erros,
       sum(por_ia)::integer as por_ia,
       sum(por_reserva)::integer as por_reserva,
       sum(por_palavra_chave)::integer as por_palavra_chave,
       sum(por_midia)::integer as por_midia,
       sum(reservas)::integer as reservas,
       sum(reservas_pessoas)::integer as reservas_pessoas
  from chatbot_resumo_diario
 group by account_id, date_trunc('month', dia);

alter table chatbot_resumo_diario enable row level security;
revoke all on chatbot_resumo_diario, chatbot_resumo_mensal from anon, authenticated;

-- Fecha os dias que já terminaram e ainda não têm resumo. Dia fechado nunca é recalculado (a
-- limpeza dos 30 dias só faria o número diminuir), e um dia que o cron perdeu entra na próxima vez.
create or replace function chatbot_fechar_resumo_diario() returns integer
language sql set search_path = public as $$
  with hoje as (select (now() at time zone 'America/Sao_Paulo')::date as dia),
  mensagens as (
    select t.account_id, (t.criado_em at time zone 'America/Sao_Paulo')::date as dia,
           t.instagram_scoped_id as pessoa, t.status, t.tipo_resposta
      from chatbot_atendimentos t
  ),
  estreias as ( -- primeiro dia de cada pessoa em cada mês
    select account_id, pessoa, min(dia) as dia from mensagens
     group by account_id, pessoa, date_trunc('month', dia)
  ),
  por_dia as (
    select m.account_id, m.dia, count(*) as mensagens, count(distinct m.pessoa) as pessoas,
           count(*) filter (where m.status = 'respondido') as respondidas,
           count(*) filter (where m.status = 'sem_resposta') as sem_resposta,
           count(*) filter (where m.status = 'erro') as erros,
           count(*) filter (where m.tipo_resposta = 'gemini') as por_ia,
           count(*) filter (where m.tipo_resposta = 'reserva') as por_reserva,
           count(*) filter (where m.tipo_resposta = 'palavra_chave') as por_palavra_chave,
           count(*) filter (where m.tipo_resposta = 'midia') as por_midia
      from mensagens m group by m.account_id, m.dia
  ),
  novas as (select account_id, dia, count(*) as total from estreias group by account_id, dia),
  reservas as (
    select r.account_id, (r.confirmado_em at time zone 'America/Sao_Paulo')::date as dia,
           count(*) as reservas, coalesce(sum(r.quantidade_pessoas), 0) as pessoas
      from chatbot_reservations r
     where r.confirmado_em >= now() - interval '32 days'
     group by 1, 2
  ),
  gravados as (
    insert into chatbot_resumo_diario
      (account_id, dia, mensagens, pessoas, pessoas_novas_no_mes, respondidas, sem_resposta, erros,
       por_ia, por_reserva, por_palavra_chave, por_midia, reservas, reservas_pessoas)
    select coalesce(d.account_id, r.account_id), coalesce(d.dia, r.dia),
           coalesce(d.mensagens, 0), coalesce(d.pessoas, 0), coalesce(n.total, 0),
           coalesce(d.respondidas, 0), coalesce(d.sem_resposta, 0), coalesce(d.erros, 0),
           coalesce(d.por_ia, 0), coalesce(d.por_reserva, 0), coalesce(d.por_palavra_chave, 0),
           coalesce(d.por_midia, 0), coalesce(r.reservas, 0), coalesce(r.pessoas, 0)
      from por_dia d
      full join reservas r on r.account_id = d.account_id and r.dia = d.dia
      left join novas n on n.account_id = d.account_id and n.dia = d.dia
     where coalesce(d.dia, r.dia) < (select dia from hoje)
       -- Antes disso a limpeza já levou as conversas: o dia sairia pela metade.
       and coalesce(d.dia, r.dia) >= (select dia from hoje) - 31
    on conflict (account_id, dia) do nothing
    returning 1
  )
  select count(*)::integer from gravados;
$$;
revoke execute on function chatbot_fechar_resumo_diario() from public, anon, authenticated;

-- 05:30 UTC = 02:30 em São Paulo, antes da limpeza das 06:00 UTC (limpar-atendimentos-antigos).
select cron.schedule('chatbot-resumo-diario', '30 5 * * *', 'select public.chatbot_fechar_resumo_diario()');
