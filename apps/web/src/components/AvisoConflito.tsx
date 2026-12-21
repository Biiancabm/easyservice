import { TriangleAlert } from 'lucide-react';
import type { ConflitoHorario } from '../lib/erros';
import { formatarDataHora } from '../lib/format';
import { Button } from './ui/Button';

const MAX_VISIVEIS = 6;

// Aviso de dois passeios no mesmo horário. Quem pode confirmar (admin e passeador) recebe
// o botão para seguir mesmo assim, porque passeio em grupo existe.
export function AvisoConflito({
  conflito,
  rotulo,
  enviando,
  onConfirmar,
}: {
  conflito: ConflitoHorario;
  rotulo: string;
  enviando: boolean;
  onConfirmar: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-lg border border-border-strong bg-surface p-3.5 text-sm">
      <div className="flex gap-2.5">
        <TriangleAlert size={16} className="mt-0.5 shrink-0 text-danger" />
        <div className="min-w-0">
          <p className="font-medium text-text">{conflito.mensagem}</p>
          <ul className="mt-1 text-[13px] text-text-muted">
            {conflito.passeios.slice(0, MAX_VISIVEIS).map((p, i) => (
              <li key={i}>
                {formatarDataHora(p.dataAgendada)} · {p.assistido ? `${p.assistido}, de ${p.cliente}` : p.cliente}
              </li>
            ))}
            {conflito.passeios.length > MAX_VISIVEIS && <li>e mais {conflito.passeios.length - MAX_VISIVEIS}</li>}
          </ul>
          <p className="mt-1 text-[13px] text-text-muted">Se for um passeio em grupo, pode confirmar.</p>
        </div>
      </div>
      <Button type="button" variant="secondary" tamanho="sm" className="self-end" loading={enviando} onClick={onConfirmar}>
        {rotulo}
      </Button>
    </div>
  );
}
