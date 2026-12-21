// Dados da pessoa que podem ir para as telas (nunca o hash da senha)
export const USER_SEGURO = {
  select: { id: true, nome: true, email: true, telefone: true },
};

// Vínculo sem comissão nem salário: é o que clientes e colegas podem receber.
// Usar no lugar de "include", que devolveria todos os campos do vínculo.
export const VINCULO_SEGURO = {
  select: {
    id: true,
    userId: true,
    empresaId: true,
    papel: true,
    status: true,
    criadoEm: true,
    vinculoResponsavelId: true,
    user: USER_SEGURO,
  },
};
