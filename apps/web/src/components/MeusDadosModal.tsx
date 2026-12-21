import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useAuth } from '../lib/auth-context';
import { mensagemDaApi } from '../lib/erros';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Modal } from './ui/Modal';

// Nome, telefone e endereço da própria pessoa. Montar só quando abrir, para começar com o que está salvo
export function MeusDadosModal({ onClose }: { onClose: () => void }) {
  const { user, atualizarPerfil } = useAuth();
  const queryClient = useQueryClient();
  const [nome, setNome] = useState(user?.nome ?? '');
  const [telefone, setTelefone] = useState(user?.telefone ?? '');
  const [endereco, setEndereco] = useState(user?.endereco ?? '');
  const [instrucoesAcesso, setInstrucoesAcesso] = useState(user?.instrucoesAcesso ?? '');

  const salvar = useMutation({
    mutationFn: () =>
      atualizarPerfil({
        nome: nome.trim(),
        telefone: telefone.trim(),
        endereco: endereco.trim(),
        instrucoesAcesso: instrucoesAcesso.trim(),
      }),
    onSuccess: () => {
      // O nome e o contato aparecem em quase todas as telas
      queryClient.invalidateQueries();
      onClose();
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    salvar.mutate();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Meus dados"
      description="Só a empresa e o passeador que atende você veem seu telefone e endereço."
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <Input
          label="Nome"
          name="meuNome"
          autoComplete="name"
          required
          value={nome}
          onChange={(e) => setNome(e.target.value)}
        />
        <Input
          label="Telefone (WhatsApp)"
          name="meuTelefone"
          type="tel"
          autoComplete="tel"
          placeholder="(11) 91234-5678"
          value={telefone}
          onChange={(e) => setTelefone(e.target.value)}
        />

        <div className="flex flex-col gap-5 border-t border-border pt-5">
          <p className="text-[13px] text-text-muted">
            Você é cliente? Preencha onde o passeador busca o pet. Se não for, pode deixar vazio.
          </p>
          <Input
            label="Endereço"
            name="meuEndereco"
            autoComplete="street-address"
            placeholder="Rua, número, bairro e cidade"
            maxLength={200}
            value={endereco}
            onChange={(e) => setEndereco(e.target.value)}
          />
          <div>
            <label htmlFor="minhasInstrucoes" className="rotulo">
              Como entrar
            </label>
            <textarea
              id="minhasInstrucoes"
              rows={2}
              maxLength={300}
              placeholder="Ex.: Apto 32, avisar na portaria. A chave fica com o porteiro."
              value={instrucoesAcesso}
              onChange={(e) => setInstrucoesAcesso(e.target.value)}
              className="campo"
            />
          </div>
        </div>

        {salvar.isError && (
          <p role="alert" className="text-sm text-danger">
            {mensagemDaApi(salvar.error, 'Não foi possível salvar. Tente de novo.')}
          </p>
        )}

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={salvar.isPending} disabled={!nome.trim()}>
            Salvar
          </Button>
        </div>
      </form>
    </Modal>
  );
}
