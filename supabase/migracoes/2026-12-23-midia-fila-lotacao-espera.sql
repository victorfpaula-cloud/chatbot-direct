-- Áudio/foto/story, fila de novas tentativas, lotação atômica, lembrete de desistência e lista de
-- espera. Só acrescenta: nenhuma coluna ou função existente muda.

alter table chatbot_account_settings
  add column if not exists midia_direct_habilitada boolean not null default true,
  add column if not exists reserva_recuperacao_habilitada boolean not null default true,
  add column if not exists reserva_lista_espera_habilitada boolean not null default true;

-- Um humano escreveu no meio da reserva: o lembrete automático não sai nessa conversa.
alter table chatbot_conversations add column if not exists humano_respondeu_em timestamptz;

-- Mensagem em atendimento. A linha some quando termina; se sobrar, o cron tenta de novo.
create table if not exists chatbot_eventos_direct (
  message_id text primary key,
  account_id uuid not null references chatbot_accounts(id) on delete cascade,
  cliente_id text not null,
  payload jsonb not null,
  texto_extraido text,
  tentativas integer not null default 1,
  ultimo_erro text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists chatbot_eventos_direct_atualizado on chatbot_eventos_direct (atualizado_em);

create table if not exists chatbot_lembretes_reserva (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references chatbot_accounts(id) on delete cascade,
  instagram_scoped_id text not null,
  etapa text,
  enviado_em timestamptz not null default now()
);
create index if not exists chatbot_lembretes_reserva_cliente on chatbot_lembretes_reserva (account_id, instagram_scoped_id, enviado_em);

create table if not exists chatbot_lista_espera (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references chatbot_accounts(id) on delete cascade,
  instagram_scoped_id text not null,
  cliente_nome text,
  cliente_username text,
  whatsapp text,
  data_reserva date not null,
  periodo text,
  quantidade_pessoas integer not null,
  -- aguardando | avisado | equipe (vaga abriu, mas só dá pra chamar no WhatsApp) | atendida | desistiu | expirada | removida
  status text not null default 'aguardando',
  criado_em timestamptz not null default now(),
  avisado_em timestamptz
);
create index if not exists chatbot_lista_espera_conta on chatbot_lista_espera (account_id, data_reserva, status);

create table if not exists chatbot_segredos_internos (chave text primary key, valor text not null);
insert into chatbot_segredos_internos values
  ('cron_direct', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict do nothing;

alter table chatbot_eventos_direct enable row level security;
alter table chatbot_lembretes_reserva enable row level security;
alter table chatbot_lista_espera enable row level security;
alter table chatbot_segredos_internos enable row level security;
revoke all on chatbot_eventos_direct, chatbot_lembretes_reserva, chatbot_lista_espera, chatbot_segredos_internos from anon, authenticated;

-- Mesma regra de cabeNoLimite (src/lib/reservas.ts): nas últimas 3 vagas, aceita passar até 2.
create or replace function chatbot_cabe_no_limite(p_ja integer, p_novas integer, p_limite integer)
returns boolean language sql immutable set search_path = public as $$
  select p_limite is null or p_ja + p_novas <= p_limite
      or (p_ja >= p_limite - 3 and p_ja + p_novas <= p_limite + 2);
$$;

-- Confere a lotação e grava na MESMA transação, um pedido por vez para cada dia+período: duas
-- confirmações simultâneas não passam mais juntas. Pedido repetido devolve a reserva já feita.
create or replace function chatbot_confirmar_reserva(
  p_account_id uuid, p_data date, p_periodo text, p_pessoas integer, p_limite integer,
  p_dia_inteiro boolean, p_scoped_id text, p_nome text, p_username text, p_whatsapp text
) returns table (situacao text, reserva_id uuid, ja_reservado integer)
language plpgsql set search_path = public as $$
declare
  v_ja integer;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(
    p_account_id::text || '|' || p_data::text || '|' || case when p_dia_inteiro then '*' else coalesce(p_periodo, '') end, 0));

  select r.id into v_id from chatbot_reservations r
   where r.account_id = p_account_id and r.data_reserva = p_data
     and r.periodo is not distinct from p_periodo and r.quantidade_pessoas = p_pessoas
     and ((r.instagram_scoped_id = p_scoped_id and r.confirmado_em > now() - interval '10 minutes')
       or (p_scoped_id like 'externo:%' and r.instagram_scoped_id like 'externo:%'
           and r.whatsapp = p_whatsapp and r.cliente_nome is not distinct from p_nome
           and r.confirmado_em > now() - interval '2 minutes'))
   limit 1;
  if v_id is not null then
    return query select 'repetida'::text, v_id, 0;
    return;
  end if;

  select coalesce(sum(r.quantidade_pessoas), 0)::integer into v_ja from chatbot_reservations r
   where r.account_id = p_account_id and r.data_reserva = p_data
     and (p_dia_inteiro or r.periodo is not distinct from p_periodo);

  if not chatbot_cabe_no_limite(v_ja, p_pessoas, p_limite) then
    return query select 'lotado'::text, null::uuid, v_ja;
    return;
  end if;

  insert into chatbot_reservations (account_id, instagram_scoped_id, cliente_nome, cliente_instagram_username,
      data_reserva, periodo, quantidade_pessoas, whatsapp, confirmado_em, sheet_sincronizado)
  values (p_account_id, p_scoped_id, p_nome, p_username, p_data, p_periodo, p_pessoas, p_whatsapp, now(), false)
  returning id into v_id;
  return query select 'ok'::text, v_id, v_ja;
end;
$$;

-- Cliente mudando o número de pessoas pelo Direct: aumentar também respeita a lotação.
create or replace function chatbot_alterar_pessoas_da_reserva(
  p_reserva_id uuid, p_account_id uuid, p_pessoas integer, p_limite integer, p_dia_inteiro boolean
) returns table (situacao text, anterior integer)
language plpgsql set search_path = public as $$
declare
  v_reserva chatbot_reservations%rowtype;
  v_outras integer;
begin
  select * into v_reserva from chatbot_reservations where id = p_reserva_id and account_id = p_account_id;
  if not found then
    return query select 'nao_encontrada'::text, null::integer;
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    p_account_id::text || '|' || v_reserva.data_reserva::text || '|' || case when p_dia_inteiro then '*' else coalesce(v_reserva.periodo, '') end, 0));
  select * into v_reserva from chatbot_reservations where id = p_reserva_id for update;
  if not found then
    return query select 'nao_encontrada'::text, null::integer;
    return;
  end if;

  if p_pessoas > v_reserva.quantidade_pessoas then
    select coalesce(sum(r.quantidade_pessoas), 0)::integer into v_outras from chatbot_reservations r
     where r.account_id = p_account_id and r.data_reserva = v_reserva.data_reserva and r.id <> p_reserva_id
       and (p_dia_inteiro or r.periodo is not distinct from v_reserva.periodo);
    if not chatbot_cabe_no_limite(v_outras, p_pessoas, p_limite) then
      return query select 'lotado'::text, v_reserva.quantidade_pessoas;
      return;
    end if;
  end if;

  update chatbot_reservations set quantidade_pessoas = p_pessoas where id = p_reserva_id;
  return query select 'ok'::text, v_reserva.quantidade_pessoas;
end;
$$;

-- Chamada pelo pg_cron. Só acorda a aplicação quando existe algo a fazer.
create or replace function chatbot_disparar_tarefas() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_hora integer := extract(hour from now() at time zone 'America/Sao_Paulo');
  v_minuto integer := extract(minute from now());
  v_tem boolean;
begin
  delete from chatbot_eventos_direct where criado_em < now() - interval '7 days';

  select exists (select 1 from chatbot_eventos_direct
                  where tentativas < 3 and atualizado_em < now() - interval '90 seconds'
                    and criado_em > now() - interval '3 hours')
      or (v_hora between 9 and 21 and exists (
            select 1 from chatbot_conversations c
             where c.fluxo_atual = 'reserva' and c.etapa_atual not like 'lista_espera%'
               and c.humano_respondeu_em is null and not (c.dados_coletados ? 'da_lista_espera')
               and c.atualizado_em between now() - interval '55 minutes' and now() - interval '25 minutes'
               and not exists (select 1 from chatbot_lembretes_reserva l
                                where l.account_id = c.account_id and l.instagram_scoped_id = c.instagram_scoped_id
                                  and l.enviado_em > now() - interval '24 hours')))
      or (v_hora between 9 and 21 and v_minuto % 10 < 2
          and exists (select 1 from chatbot_lista_espera where status = 'aguardando'))
    into v_tem;

  if v_tem then
    perform net.http_post(
      url := 'https://chatbot-direct.vercel.app/api/cron/direct',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
        (select valor from chatbot_segredos_internos where chave = 'cron_direct')),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000);
  end if;
end;
$$;

revoke execute on function chatbot_cabe_no_limite(integer, integer, integer) from public, anon, authenticated;
revoke execute on function chatbot_confirmar_reserva(uuid, date, text, integer, integer, boolean, text, text, text, text) from public, anon, authenticated;
revoke execute on function chatbot_alterar_pessoas_da_reserva(uuid, uuid, integer, integer, boolean) from public, anon, authenticated;
revoke execute on function chatbot_disparar_tarefas() from public, anon, authenticated;
grant execute on function chatbot_cabe_no_limite(integer, integer, integer) to service_role;
grant execute on function chatbot_confirmar_reserva(uuid, date, text, integer, integer, boolean, text, text, text, text) to service_role;
grant execute on function chatbot_alterar_pessoas_da_reserva(uuid, uuid, integer, integer, boolean) to service_role;

-- Depois do deploy da rota /api/cron/direct:
-- select cron.schedule('chatbot-tarefas-direct', '*/2 * * * *', 'select public.chatbot_disparar_tarefas()');
