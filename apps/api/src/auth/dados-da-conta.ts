import { User } from '@prisma/client';

// O que a própria pessoa recebe sobre a conta dela (nunca o hash da senha)
export function dadosDaConta({ id, nome, email, telefone, endereco, instrucoesAcesso }: User) {
  return { id, nome, email, telefone, endereco, instrucoesAcesso };
}
