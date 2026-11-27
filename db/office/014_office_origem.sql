-- Coleta da origem das capturas (items.source) na sala Produto. Só liga uma ferramenta de leitura existente no código.
insert into office.agent_tools (department_id, tool_id) values ('produto', 'banco.origem') on conflict do nothing;
