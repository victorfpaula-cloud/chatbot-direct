-- Análises do painel (conta e franquia). Só acrescenta: nenhuma tabela, função ou tarefa que já existe muda.

-- Só contagens por dia, sem nome, @ nem mensagem de ninguém. Fica guardado depois que as conversas são apagadas.
create table if not exists chatbot_perfil_diario (
  account_id uuid not null references chatbot_accounts(id) on delete cascade,
  dia date not null, -- dia civil de São Paulo
  itens jsonb not null default '{}', -- pessoas que citaram cada produto ou tema
  rapidez jsonb not null default '{}', -- respostas por faixa de espera
  primary key (account_id, dia)
);
alter table chatbot_perfil_diario enable row level security;

-- Produtos e temas citados. Os nomes que aparecem na tela ficam em src/lib/analises.ts.
create or replace function chatbot_itens_da_mensagem(p_texto text) returns text[]
language sql immutable set search_path to 'public' as $$
  with m as (
    select regexp_replace(translate(lower(coalesce(p_texto, '')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'),
      -- Felicitação e cumprimento não são assunto.
      '\m(feliz|bom|otimo|lindo|abencoado) (natal|ano novo|pascoa)\M', ' ', 'g') as t
  )
  select coalesce(array_agg(v.item), '{}') from m, (values
    ('bolo', '\m(bolos?|bolinhos?)\M'), ('torta', '\mtortas?\M'), ('cheesecake', '\mcheese ?cakes?\M'), ('brigadeiro', '\mbrigadeiros?\M'),
    ('brownie', '\mbrownies?\M'), ('cookie', '\mcookies?\M'), ('cupcake', '\mcup ?cakes?\M'), ('tiramisu', '\mtiramis[su]\w*\M'),
    ('merengue', '\mmerengues?\M'), ('pudim', '\mpudi(m|ns)\M'), ('mousse', '\m(mousses?|musses?)\M'), ('morango', '\mmorangos?\M'),
    ('chocolate', '\mchocolates?\M'), ('pistache', '\mpistaches?\M'), ('doces', '\m(doces|docinhos?)\M'), ('salgados', '\m(salgados?|salgadinhos?)\M'),
    ('croissant', '\mcroiss?ants?\M'), ('coxinha', '\mcoxinhas?\M'), ('cafe_da_manha', '\m(cafe da manha|brunch)\M'), ('cafe', '\m(cafe(?! da manha)|capp?uc+in\w*|expresso)\M'),
    ('sobremesa', '\msobremesas?\M'), ('sorvete', '\m(sorvetes?|milk ?shakes?)\M'), ('cesta', '\mcestas?\M'), ('panetone', '\m(panetones?|chocotones?)\M'),
    ('rodizio', '\mrodizios?\M'), ('sushi', '\msushis?\M'), ('sashimi', '\msashimis?\M'), ('temaki', '\mtemakis?\M'), ('hot_roll', '\mhot ?rolls?\M'),
    ('combo', '\m(combos?|combinados?)\M'), ('salmao', '\msalmao\M'), ('camarao', '\mcamar(ao|oes)\M'), ('yakisoba', '\myakis?sobas?\M'),
    ('costela', '\mcostelas?\M'), ('picanha', '\mpicanhas?\M'), ('parmegiana', '\mparmegianas?\M'), ('frango', '\mfrangos?\M'), ('risoto', '\mris+otos?\M'),
    ('massas', '\m(massas|macarrao|macarronada|lasanhas?|nhoques?)\M'), ('pizza', '\mpizzas?\M'), ('hamburguer', '\m(hamburgu\w+|burgu?ers?|lanches?)\M'),
    ('batata', '\mbatatas?\M'), ('porcao', '\mporc(ao|oes)\M'), ('marmita', '\m(marmit\w+|prato feito|executivo)\M'), ('chopp', '\m(chop+s?|cervejas?)\M'), ('vinho', '\mvinhos?\M'), ('drinks', '\m(drinks?|caipirinhas?)\M'),
    ('natal', '\m(natal|natalin\w+|ceia)\M'), ('ano_novo', '\m(ano novo|reveillon|virada do ano)\M'), ('pascoa', '\m(pascoa|ovos? de (pascoa|colher))\M'),
    ('maes', '\mdia das maes\M'), ('pais', '\mdia dos pais\M'), ('namorados', '\mdia dos namorados\M'),
    ('parcerias', '\m(parceri\w+|divulga\w+|influenc\w+|influencers?|permutas?|collabs?|criador\w* de conteudo|trafego pago|marketing|redes sociais)\M'),
    ('franquia', '\m(franquias?|franquead\w+|franchising)\M'), ('restricoes', '\m(gluten|lactose|vegan\w+|vegetarian\w+|diabet\w+|celiac\w+|(sem|zero) acucar)\M'),
    ('criancas', '\m(criancas?|kids?|infantil|cadeirinha)\M'), ('pet', '\m(pets?|cachorr\w+)\M'), ('estacionamento', '\mestaciona\w+\M'),
    ('musica', '\m(musica|ao vivo|karaoke)\M'), ('presente', '\m(presentes?|presentear|vale.presente)\M')
  ) as v(item, padrao) where m.t ~ v.padrao;
$$;

create or replace function chatbot_calcular_perfil(p_contas uuid[], p_de date, p_ate date)
returns table (account_id uuid, dia date, itens jsonb, rapidez jsonb)
language sql stable set search_path to 'public' as $$
  with msgs as (
    select t.account_id, (t.criado_em at time zone 'America/Sao_Paulo')::date as dia, t.instagram_scoped_id as pessoa, t.mensagem_recebida as texto, t.status,
           extract(epoch from t.criado_em - t.mensagem_recebida_em) as espera
      from chatbot_atendimentos t
     where t.account_id = any (p_contas)
       and t.criado_em >= p_de::timestamp at time zone 'America/Sao_Paulo'
       and t.criado_em < (p_ate + 1)::timestamp at time zone 'America/Sao_Paulo'
  ),
  por_item as (
    select m.account_id, m.dia, i.item, count(distinct m.pessoa) as total
      from msgs m cross join lateral unnest(chatbot_itens_da_mensagem(m.texto)) as i(item)
     where m.texto is not null and m.texto not like '[%' group by 1, 2, 3
  ),
  i as (select p.account_id, p.dia, jsonb_object_agg(p.item, p.total) as v from por_item p group by 1, 2),
  por_faixa as (
    select m.account_id, m.dia, case when m.espera <= 10 then 'ate10' when m.espera <= 20 then 'ate20' when m.espera <= 60 then 'ate60' else 'mais' end as faixa, count(*) as total
      from msgs m where m.status = 'respondido' and m.espera >= 0 group by 1, 2, 3
  ),
  r as (select p.account_id, p.dia, jsonb_object_agg(p.faixa, p.total) as v from por_faixa p group by 1, 2)
  select d.account_id, d.dia, coalesce(i.v, '{}'), coalesce(r.v, '{}')
    from (select distinct m.account_id, m.dia from msgs m) d left join i using (account_id, dia) left join r using (account_id, dia);
$$;

create or replace function chatbot_fechar_perfil_diario() returns integer
language sql set search_path to 'public' as $$
  with gravados as (
    insert into chatbot_perfil_diario (account_id, dia, itens, rapidez)
    select d.account_id, d.dia, d.itens, d.rapidez from chatbot_calcular_perfil(
      (select array_agg(id) from chatbot_accounts where not coalesce(shoppinghub, false)),
      (now() at time zone 'America/Sao_Paulo')::date - 29, (now() at time zone 'America/Sao_Paulo')::date - 1) d
    on conflict (account_id, dia) do nothing
    returning 1
  )
  select count(*)::integer from gravados;
$$;

-- Complemento de chatbot_dados_da_franquia. "clientes" olha conversa por conversa, então alcança no máximo 30 dias.
create or replace function chatbot_analises_do_painel(p_contas uuid[], p_de date, p_ate date) returns jsonb
language sql stable set search_path to 'public' as $$
  with hoje as (select (now() at time zone 'America/Sao_Paulo')::date as d),
  guardadas as (
    select t.account_id, (t.criado_em at time zone 'America/Sao_Paulo')::date as dia, t.instagram_scoped_id as pessoa, t.status, t.tipo_resposta, t.mensagem_recebida as texto
      from chatbot_atendimentos t, hoje
     where t.account_id = any (p_contas) and t.criado_em >= (hoje.d - 29)::timestamp at time zone 'America/Sao_Paulo'
       and t.criado_em < (p_ate + 1)::timestamp at time zone 'America/Sao_Paulo'
  ),
  por_pessoa as (
    select g.account_id, g.pessoa, min(g.dia) as primeiro, max(g.dia) as ultimo,
           count(*) filter (where g.dia >= p_de) as msgs, bool_or(g.status = 'respondido' and g.dia >= p_de) as atendida,
           bool_or(g.dia >= p_de and g.texto like '[marcou%') as marcou,
           bool_and(g.dia < p_de or g.texto is null or g.texto like '[mensagem sem texto%' or g.texto like '[marcou%') as so_midia
      from guardadas g group by 1, 2 having max(g.dia) >= p_de
  ),
  clientes as (
    select p.account_id, count(*)::int as pessoas, count(*) filter (where p.atendida)::int as atendidas,
           count(*) filter (where p.marcou)::int as marcaram, count(*) filter (where p.so_midia and not p.atendida)::int as so_midia,
           count(*) filter (where p.primeiro < p.ultimo)::int as voltaram,
           count(*) filter (where exists (select 1 from chatbot_reservations v where v.account_id = p.account_id and v.instagram_scoped_id = p.pessoa
             and (v.confirmado_em at time zone 'America/Sao_Paulo')::date between greatest(p_de, (select d from hoje) - 29) and p_ate))::int as reservaram,
           count(*) filter (where p.msgs = 1)::int as c1, count(*) filter (where p.msgs between 2 and 3)::int as c2,
           count(*) filter (where p.msgs between 4 and 9)::int as c4, count(*) filter (where p.msgs >= 10)::int as c10
      from por_pessoa p group by 1
  ),
  dias as (
    select s.account_id, s.dia, s.mensagens, s.por_ia, s.por_reserva, s.por_palavra_chave, s.por_midia
      from chatbot_resumo_diario s where s.account_id = any (p_contas) and s.dia between p_de and p_ate
    union all
    select g.account_id, g.dia, count(*)::int, (count(*) filter (where g.tipo_resposta = 'gemini'))::int, (count(*) filter (where g.tipo_resposta = 'reserva'))::int,
           (count(*) filter (where g.tipo_resposta = 'palavra_chave'))::int, (count(*) filter (where g.tipo_resposta = 'midia'))::int
      from guardadas g, hoje where g.dia between greatest(p_de, hoje.d - 1) and p_ate
       and not exists (select 1 from chatbot_resumo_diario s where s.account_id = g.account_id and s.dia = g.dia) group by 1, 2
  ),
  detalhes as (
    select s.account_id, s.dia, s.assuntos, s.horas from chatbot_detalhe_diario s where s.account_id = any (p_contas) and s.dia between p_de and p_ate
    union all
    select c.account_id, c.dia, c.assuntos, c.horas from chatbot_calcular_detalhe(p_contas, greatest(p_de, (select d from hoje) - 1), least(p_ate, (select d from hoje))) c
     where not exists (select 1 from chatbot_detalhe_diario s where s.account_id = c.account_id and s.dia = c.dia)
  ),
  perfis as (
    select s.account_id, s.dia, s.itens, s.rapidez from chatbot_perfil_diario s where s.account_id = any (p_contas) and s.dia between p_de and p_ate
    union all
    select c.account_id, c.dia, c.itens, c.rapidez from chatbot_calcular_perfil(p_contas, greatest(p_de, (select d from hoje) - 1), least(p_ate, (select d from hoje))) c
     where not exists (select 1 from chatbot_perfil_diario s where s.account_id = c.account_id and s.dia = c.dia)
  )
  select jsonb_build_object(
    'clientes', (select coalesce(jsonb_agg(to_jsonb(c)), '[]') from clientes c),
    'origem', (select jsonb_build_object('ia', coalesce(sum(por_ia), 0), 'reserva', coalesce(sum(por_reserva), 0), 'palavra_chave', coalesce(sum(por_palavra_chave), 0), 'midia', coalesce(sum(por_midia), 0)) from dias),
    'dias', (select coalesce(jsonb_agg(jsonb_build_array(account_id, dia, mensagens) order by dia), '[]') from dias),
    'semana', (select coalesce(jsonb_agg(jsonb_build_array(x.d, x.h, x.total)), '[]') from (
      select extract(isodow from d.dia)::int - 1 as d, e.key::int as h, sum(e.value::int)::int as total from detalhes d cross join lateral jsonb_each_text(d.horas) e group by 1, 2) x),
    'assuntos', (select coalesce(jsonb_agg(jsonb_build_array(x.account_id, x.key, x.total)), '[]') from (
      select d.account_id, e.key, sum(e.value::int)::int as total from detalhes d cross join lateral jsonb_each_text(d.assuntos) e group by 1, 2) x),
    'itens', (select coalesce(jsonb_object_agg(x.key, x.total), '{}') from (
      select e.key, sum(e.value::int)::int as total from perfis d cross join lateral jsonb_each_text(d.itens) e group by 1) x),
    'rapidez', (select coalesce(jsonb_object_agg(x.key, x.total), '{}') from (
      select e.key, sum(e.value::int)::int as total from perfis d cross join lateral jsonb_each_text(d.rapidez) e group by 1) x)
  );
$$;

revoke execute on function chatbot_itens_da_mensagem(text), chatbot_calcular_perfil(uuid[], date, date), chatbot_fechar_perfil_diario(), chatbot_analises_do_painel(uuid[], date, date) from public, anon, authenticated;
grant execute on function chatbot_itens_da_mensagem(text), chatbot_calcular_perfil(uuid[], date, date), chatbot_fechar_perfil_diario(), chatbot_analises_do_painel(uuid[], date, date) to service_role;

-- 05:45 UTC: depois do detalhe (05:40) e antes da limpeza das conversas (06:00).
select cron.schedule('chatbot-perfil-diario', '45 5 * * *', 'select public.chatbot_fechar_perfil_diario()');
select chatbot_fechar_perfil_diario();
