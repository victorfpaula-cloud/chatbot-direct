-- Área da franquia. Só acrescenta: nenhuma tabela, função ou tarefa que já existe muda.

create table if not exists chatbot_franquias (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  criado_em timestamptz not null default now()
);

-- Cada conta é unidade de no máximo uma franquia. Apagar a franquia só desfaz o grupo: as contas ficam.
create table if not exists chatbot_franquia_unidades (
  account_id uuid primary key references chatbot_accounts(id) on delete cascade,
  franquia_id uuid not null references chatbot_franquias(id) on delete cascade,
  apelido text
);
create index if not exists chatbot_franquia_unidades_franquia_idx on chatbot_franquia_unidades (franquia_id);

-- Login do franqueador: só enxerga o painel da própria franquia.
create table if not exists chatbot_franquia_acessos (
  id uuid primary key default gen_random_uuid(),
  franquia_id uuid not null references chatbot_franquias(id) on delete cascade,
  usuario text not null,
  senha_hash text not null,
  falhas integer not null default 0,
  bloqueado_ate timestamptz,
  ultimo_login_em timestamptz,
  criado_em timestamptz not null default now()
);
create unique index if not exists chatbot_franquia_acessos_usuario_idx on chatbot_franquia_acessos (lower(usuario));
create index if not exists chatbot_franquia_acessos_franquia_idx on chatbot_franquia_acessos (franquia_id);

create table if not exists chatbot_franquia_sessoes (
  token_hash text primary key,
  acesso_id uuid not null references chatbot_franquia_acessos(id) on delete cascade,
  expira_em timestamptz not null
);
create index if not exists chatbot_franquia_sessoes_acesso_idx on chatbot_franquia_sessoes (acesso_id);

-- Complemento do chatbot_resumo_diario: só contagens, sem nome, @ nem mensagem de ninguém.
create table if not exists chatbot_detalhe_diario (
  account_id uuid not null references chatbot_accounts(id) on delete cascade,
  dia date not null, -- dia civil de São Paulo
  assuntos jsonb not null, -- {"precos": 12}: pessoas que falaram do assunto no dia
  horas jsonb not null, -- {"19": 30}: mensagens recebidas por hora
  sem_texto integer not null, -- marcações, fotos e áudios que o bot não respondeu
  respondidas_fora integer not null, -- respondidas à noite, cedo ou no fim de semana
  nao_soube integer not null,
  tempo_soma integer not null, -- segundos até responder, somados
  tempo_qtd integer not null,
  primary key (account_id, dia)
);

alter table chatbot_franquias enable row level security;
alter table chatbot_franquia_unidades enable row level security;
alter table chatbot_franquia_acessos enable row level security;
alter table chatbot_franquia_sessoes enable row level security;
alter table chatbot_detalhe_diario enable row level security;
revoke all on chatbot_franquias, chatbot_franquia_unidades, chatbot_franquia_acessos, chatbot_franquia_sessoes, chatbot_detalhe_diario from anon, authenticated;

-- De que assunto é a mensagem. Uma mensagem pode ser de mais de um; saudação não é de nenhum.
create or replace function chatbot_assuntos_da_mensagem(p_texto text, p_tipo text) returns text[]
language sql immutable set search_path to 'public' as $$
  with m as (select translate(lower(coalesce(p_texto, '')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') as t)
  select array_remove(array[
    case when p_tipo = 'reserva' or t ~ '\m(reserv\w*|mesas?)\M' then 'reservas' end,
    case when t ~ '\m(precos?|valor\w*|custa\w*|custo|promoc\w*|descontos?|cupom|cupons|gratis)\M|\mquanto\M.{0,12}\m(e|esta|ta|fica|sai|cobra\w*)\M' then 'precos' end,
    case when t ~ '\m(cardapio\w*|menu|rodizio\w*|sobremesas?|bolos?|tortas?|pratos?|sabor\w*|combos?|combinad\w+|sushi\w*|temaki\w*|cupcakes?|doces?|salgad\w+|brigadeir\w*|cafe|gluten|lactose|vegan\w*|vegetarian\w*|porcao|porcoes)\M' then 'cardapio' end,
    case when t ~ '\m(horarios?|abert[oa]s?|abre[m]?|abrir|abrira\w*|fecha\w*|funciona\w*|atendem)\M|\mque horas\M' then 'horario' end,
    case when t ~ '\m(enderecos?|localiza\w*|unidades?|lojas?|estaciona\w*|como (chego|chegar))\M|\monde (fica\w*|e|voces|vcs|esta\w*)\M' then 'endereco' end,
    case when t ~ '\m(encomend\w*|pedidos?|delivery|entreg\w*|ifood|retirar|retirada)\M' then 'pedidos' end,
    case when t ~ '\m(anivers\w*|eventos?|festas?|confraterniza\w*|comemora\w*|casamentos?|decora\w*)\M' then 'eventos' end,
    case when t ~ '\m(pagamentos?|pagar|pix|cartao|cartoes|alelo|sodexo|ticket|vr|vale (refeicao|alimentacao))\M' then 'pagamento' end,
    case when t ~ '\m(curriculos?|vagas? de|emprego\w*|contratando|trabalhar (ai|com|na|no))\M' then 'emprego' end,
    case when t ~ '\m(reclama\w*|demora\w*|atrasad\w*|atraso|pessim\w*|horrivel|estragad\w*|veio (errad\w|fri\w)|nao (chegou|veio))\M' then 'reclamacoes' end,
    case when t ~ '\m(whatsapp|whats|zap|telefone|atendente|humano|falar com)\M' then 'contato' end
  ], null) from m;
$$;

create or replace function chatbot_calcular_detalhe(p_contas uuid[], p_de date, p_ate date)
returns table (account_id uuid, dia date, assuntos jsonb, horas jsonb, sem_texto integer, respondidas_fora integer, nao_soube integer, tempo_soma integer, tempo_qtd integer)
language sql stable set search_path to 'public' as $$
  with msgs as (
    select t.account_id, (t.criado_em at time zone 'America/Sao_Paulo')::date as dia, t.instagram_scoped_id as pessoa,
           t.status, t.tipo_resposta, t.mensagem_recebida as texto, t.resposta_enviada as resposta,
           coalesce(t.mensagem_recebida_em, t.criado_em) at time zone 'America/Sao_Paulo' as chegou,
           extract(epoch from t.criado_em - t.mensagem_recebida_em) as espera
      from chatbot_atendimentos t
     where t.account_id = any (p_contas)
       and t.criado_em >= p_de::timestamp at time zone 'America/Sao_Paulo'
       and t.criado_em < (p_ate + 1)::timestamp at time zone 'America/Sao_Paulo'
  ),
  por_assunto as (
    select m.account_id, m.dia, a.assunto, count(distinct m.pessoa) as total
      from msgs m cross join lateral unnest(chatbot_assuntos_da_mensagem(m.texto, m.tipo_resposta)) as a(assunto)
     group by 1, 2, 3
  ),
  a as (select p.account_id, p.dia, jsonb_object_agg(p.assunto, p.total) as v from por_assunto p group by 1, 2),
  por_hora as (select m.account_id, m.dia, extract(hour from m.chegou)::int as hora, count(*) as total from msgs m group by 1, 2, 3),
  h as (select p.account_id, p.dia, jsonb_object_agg(p.hora, p.total) as v from por_hora p group by 1, 2),
  g as (
    select m.account_id, m.dia,
           count(*) filter (where m.status = 'sem_resposta' and (m.texto is null or m.texto like '[mensagem sem texto%' or m.texto like '[marcou%'))::int as sem_texto,
           count(*) filter (where m.status = 'respondido' and (extract(isodow from m.chegou) >= 6 or extract(hour from m.chegou) < 9 or extract(hour from m.chegou) >= 18))::int as fora,
           -- Mesmos trechos de TRECHOS_DE_NAO_SEI (src/lib/baseDoBot.ts).
           count(*) filter (where m.tipo_resposta = 'gemini' and m.resposta ~* 'fora do meu conhecimento|não tenho essa informa|não tenho a informa|não tenho informa|não possuo essa informa|não tenho esse dado|não tenho essa resposta|informação eu não tenho|não sei te |não sei dizer|não sei informar')::int as nao_soube,
           coalesce(sum(m.espera) filter (where m.status = 'respondido' and m.espera >= 0), 0)::int as soma,
           count(*) filter (where m.status = 'respondido' and m.espera >= 0)::int as qtd
      from msgs m group by 1, 2
  )
  select g.account_id, g.dia, coalesce(a.v, '{}'), h.v, g.sem_texto, g.fora, g.nao_soube, g.soma, g.qtd
    from g join h using (account_id, dia) left join a using (account_id, dia);
$$;

create or replace function chatbot_fechar_detalhe_diario() returns integer
language sql set search_path to 'public' as $$
  with gravados as (
    insert into chatbot_detalhe_diario
    select d.* from chatbot_calcular_detalhe(
      (select array_agg(id) from chatbot_accounts where not coalesce(shoppinghub, false)),
      -- Antes disso a limpeza de 30 dias já levou parte das conversas.
      (now() at time zone 'America/Sao_Paulo')::date - 29, (now() at time zone 'America/Sao_Paulo')::date - 1) d
    on conflict (account_id, dia) do nothing
    returning 1
  )
  select count(*)::integer from gravados;
$$;

-- Todos os números do painel, numa consulta. Dia fechado vem dos resumos; hoje (e ontem, até fechar) vem das conversas.
create or replace function chatbot_dados_da_franquia(p_contas uuid[], p_de date, p_ate date) returns jsonb
language sql stable set search_path to 'public' as $$
  with hoje as (select (now() at time zone 'America/Sao_Paulo')::date as d),
  recentes as (
    select t.account_id, (t.criado_em at time zone 'America/Sao_Paulo')::date as dia, t.instagram_scoped_id as pessoa, t.status
      from chatbot_atendimentos t
     where t.account_id = any (p_contas) and t.criado_em >= (least(p_de, date_trunc('month', p_ate)::date))::timestamp at time zone 'America/Sao_Paulo'
       and t.criado_em < (p_ate + 1)::timestamp at time zone 'America/Sao_Paulo'
  ),
  estreias as (select r.account_id, r.pessoa, min(r.dia) as dia from recentes r group by r.account_id, r.pessoa, date_trunc('month', r.dia)),
  ao_vivo as (
    select c.conta as account_id, x.dia,
           (select count(*) from recentes r where r.account_id = c.conta and r.dia = x.dia)::int as mensagens,
           (select count(*) from estreias e where e.account_id = c.conta and e.dia = x.dia)::int as novas,
           (select count(*) from recentes r where r.account_id = c.conta and r.dia = x.dia and r.status = 'respondido')::int as respondidas,
           (select count(*) from recentes r where r.account_id = c.conta and r.dia = x.dia and r.status = 'erro')::int as erros,
           (select count(*) from chatbot_reservations v where v.account_id = c.conta and (v.confirmado_em at time zone 'America/Sao_Paulo')::date = x.dia)::int as reservas,
           (select coalesce(sum(v.quantidade_pessoas), 0) from chatbot_reservations v where v.account_id = c.conta and (v.confirmado_em at time zone 'America/Sao_Paulo')::date = x.dia)::int as reservas_pessoas
      from unnest(p_contas) as c(conta), (select d as dia from hoje union all select d - 1 from hoje) x
     where x.dia between p_de and p_ate
       and not exists (select 1 from chatbot_resumo_diario s where s.account_id = c.conta and s.dia = x.dia)
  ),
  dias as (
    select s.account_id, s.dia, s.mensagens, s.pessoas_novas_no_mes as novas, s.respondidas, s.erros, s.reservas, s.reservas_pessoas
      from chatbot_resumo_diario s where s.account_id = any (p_contas) and s.dia between p_de and p_ate
    union all select * from ao_vivo
  ),
  detalhes as (
    select * from chatbot_detalhe_diario s where s.account_id = any (p_contas) and s.dia between p_de and p_ate
    union all
    select c.* from chatbot_calcular_detalhe(p_contas, greatest(p_de, (select d from hoje) - 1), least(p_ate, (select d from hoje))) c
     where not exists (select 1 from chatbot_detalhe_diario s where s.account_id = c.account_id and s.dia = c.dia)
  ),
  -- Até 30 dias dá para contar pessoa por pessoa; antes disso, cada uma conta uma vez por mês.
  pessoas as (
    select c.conta as account_id,
           case when p_de > (select d from hoje) - 30
                then (select count(distinct r.pessoa) from recentes r where r.account_id = c.conta and r.dia >= p_de)
                else (select coalesce(sum(s.novas), 0) from dias s where s.account_id = c.conta) end::int as total
      from unnest(p_contas) as c(conta)
  )
  select jsonb_build_object(
    'unidades', (select coalesce(jsonb_agg(to_jsonb(u)), '[]') from (
      select p.account_id, p.total as pessoas,
             coalesce(s.mensagens, 0) as mensagens, coalesce(s.respondidas, 0) as respondidas, coalesce(s.erros, 0) as erros,
             coalesce(s.reservas, 0) as reservas, coalesce(s.reservas_pessoas, 0) as reservas_pessoas,
             coalesce(t.sem_texto, 0) as sem_texto, coalesce(t.respondidas_fora, 0) as respondidas_fora, coalesce(t.nao_soube, 0) as nao_soube,
             -- _det: só os dias que têm detalhe, para as porcentagens fecharem.
             coalesce(c.mensagens, 0) as mensagens_det, coalesce(c.respondidas, 0) as respondidas_det,
             coalesce(t.tempo_soma, 0) as tempo_soma, coalesce(t.tempo_qtd, 0) as tempo_qtd,
             (select count(*) from chatbot_reservations v, hoje where v.account_id = p.account_id and v.data_reserva between hoje.d and hoje.d + 6)::int as proximas,
             (select coalesce(sum(v.quantidade_pessoas), 0) from chatbot_reservations v, hoje where v.account_id = p.account_id and v.data_reserva between hoje.d and hoje.d + 6)::int as proximas_pessoas
        from pessoas p
        left join (select account_id, sum(mensagens)::int as mensagens, sum(respondidas)::int as respondidas, sum(erros)::int as erros,
                          sum(reservas)::int as reservas, sum(reservas_pessoas)::int as reservas_pessoas from dias group by 1) s using (account_id)
        left join (select account_id, sum(sem_texto)::int as sem_texto, sum(respondidas_fora)::int as respondidas_fora, sum(nao_soube)::int as nao_soube,
                          sum(tempo_soma)::bigint as tempo_soma, sum(tempo_qtd)::int as tempo_qtd from detalhes group by 1) t using (account_id)
        left join (select s2.account_id, sum(s2.mensagens)::int as mensagens, sum(s2.respondidas)::int as respondidas
                     from dias s2 join detalhes d2 using (account_id, dia) group by 1) c using (account_id)
    ) u),
    'dias', (select coalesce(jsonb_agg(to_jsonb(x) order by x.dia), '[]') from (
      select dia, sum(mensagens)::int as mensagens, sum(respondidas)::int as respondidas, sum(reservas)::int as reservas from dias group by 1) x),
    'assuntos', (select coalesce(jsonb_object_agg(x.chave, x.total), '{}') from (
      select e.key as chave, sum(e.value::int)::int as total from detalhes d cross join lateral jsonb_each_text(d.assuntos) e group by 1) x),
    'horas', (select coalesce(jsonb_object_agg(x.chave, x.total), '{}') from (
      select e.key as chave, sum(e.value::int)::int as total from detalhes d cross join lateral jsonb_each_text(d.horas) e group by 1) x),
    'primeiro_dia', (select min(dia) from chatbot_resumo_diario where account_id = any (p_contas)),
    'primeiro_detalhe', (select min(dia) from chatbot_detalhe_diario where account_id = any (p_contas))
  );
$$;

revoke execute on function chatbot_assuntos_da_mensagem(text, text), chatbot_calcular_detalhe(uuid[], date, date), chatbot_fechar_detalhe_diario(), chatbot_dados_da_franquia(uuid[], date, date) from public, anon, authenticated;
grant execute on function chatbot_assuntos_da_mensagem(text, text), chatbot_calcular_detalhe(uuid[], date, date), chatbot_fechar_detalhe_diario(), chatbot_dados_da_franquia(uuid[], date, date) to service_role;

-- 05:40 UTC: depois do resumo (05:30) e antes da limpeza das conversas (06:00).
select cron.schedule('chatbot-detalhe-diario', '40 5 * * *', 'select public.chatbot_fechar_detalhe_diario()');
select chatbot_fechar_detalhe_diario();
