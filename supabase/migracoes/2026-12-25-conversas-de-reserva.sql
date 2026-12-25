-- As conversas de reserva passam a ficar 1 ano; as outras continuam saindo em 30 dias. Desde hoje
-- elas guardam o que o bot respondeu de verdade, e é isso que resolve um "o bot me confirmou pra
-- outro horário". Mesmo nome de tarefa: troca o comando, não cria uma segunda.
select cron.schedule('limpar-atendimentos-antigos', '0 6 * * *', $$
  delete from public.chatbot_atendimentos
   where criado_em < now() - interval '30 days'
     and (tipo_resposta <> 'reserva' or criado_em < now() - interval '1 year')
$$);

-- Cabeçalho de cada dia da tela Atendimentos. O app baixava uma linha por mensagem e o banco corta
-- em 1.000: na conta mais movimentada, dias inteiros sumiam ou apareciam com menos mensagens.
create or replace function chatbot_atendimentos_por_dia(p_account_id uuid, p_status text default null)
returns table (dia date, mensagens integer, pessoas integer)
language sql stable set search_path = public as $$
  select (criado_em at time zone 'America/Sao_Paulo')::date, count(*)::integer,
         count(distinct instagram_scoped_id)::integer
    from chatbot_atendimentos
   where account_id = p_account_id and (p_status is null or status = p_status)
   group by 1
   order by 1 desc
$$;
revoke execute on function chatbot_atendimentos_por_dia(uuid, text) from public, anon, authenticated;
