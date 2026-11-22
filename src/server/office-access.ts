// LinkBase Office — quem é o criador. Só o primeiro e-mail de OWNER_EMAIL abre o Office.
// Sem OWNER_EMAIL o Office não existe para ninguém (não vale a regra "primeira conta criada" do restante do app).
export const creatorEmail = () => (process.env.OWNER_EMAIL || "").split(",")[0].trim().toLowerCase();
export const isCreatorEmail = (email: string | null | undefined) => {
  const c = creatorEmail();
  return !!c && !!email && email.toLowerCase() === c;
};
