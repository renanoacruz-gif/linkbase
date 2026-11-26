-- Cadastro com verificação de e-mail: a senha escolhida fica no link de confirmação e só vale quando esse link é confirmado.
-- Até lá, users.password_hash guarda uma senha-isca que ninguém conhece. Sem isto, quem cadastrasse o e-mail de outra pessoa antes dela
-- continuaria dono da senha depois que a pessoa confirmasse o link (pré-sequestro da conta).
alter table email_verifications add column if not exists pending_hash text;
