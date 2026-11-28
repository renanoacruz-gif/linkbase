// APP_SECRET cifra as chaves de API e o segredo do segundo fator. Fraco = menos de 32 caracteres ou o valor do .env.example.
// O servidor só avisa (não recusa): trocar o segredo torna ilegível o que já foi cifrado com o anterior.
// Sem dependências: também é usado pelos testes.
export const isWeakSecret = (s: string) => s.length < 32 || /^troque-/i.test(s);
