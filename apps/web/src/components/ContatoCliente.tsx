import { MapPin, MessageCircle, Phone, type LucideIcon } from 'lucide-react';
import { juntarNomes, linksTelefone } from '../lib/format';
import type { Contato } from '../types';

// Para quem vai fazer o passeio: com quem falar, onde buscar o pet e como entrar
export function ContatoCliente({ contato, nome }: { contato: Contato; nome: string }) {
  const { telefone, endereco, instrucoesAcesso } = contato;
  const links = telefone ? linksTelefone(telefone) : null;
  const falta = [!telefone && 'o telefone', !endereco && 'o endereço'].filter((f): f is string => !!f);

  return (
    <section className="rounded-xl border border-border bg-panel shadow-card">
      <h2 className="border-b border-border px-4 py-3 text-sm font-semibold text-text">Contato e endereço</h2>
      <div className="flex flex-col gap-4 px-4 py-4 text-sm">
        {links && (
          <div>
            <p className="text-[13px] text-text-muted">{nome}</p>
            <p className="num font-medium text-text">{telefone}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <LinkBotao href={links.ligar} icon={Phone} rotulo="Ligar" />
              <LinkBotao href={links.whatsapp} icon={MessageCircle} rotulo="WhatsApp" externo />
            </div>
          </div>
        )}
        {endereco && (
          <div>
            <p className="text-[13px] text-text-muted">Endereço</p>
            <p className="wrap-anywhere text-text">{endereco}</p>
            <div className="mt-2 grid">
              <LinkBotao
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(endereco)}`}
                icon={MapPin}
                rotulo="Abrir no mapa"
                externo
              />
            </div>
          </div>
        )}
        {instrucoesAcesso && (
          <div>
            <p className="text-[13px] text-text-muted">Como entrar</p>
            <p className="wrap-anywhere whitespace-pre-line text-text">{instrucoesAcesso}</p>
          </div>
        )}
        {falta.length > 0 && (
          <p className="text-[13px] text-text-muted">
            Falta {juntarNomes(falta)}. {nome} preenche em “Meus dados”, no menu da conta.
          </p>
        )}
      </div>
    </section>
  );
}

function LinkBotao({
  href,
  icon: Icone,
  rotulo,
  externo = false,
}: {
  href: string;
  icon: LucideIcon;
  rotulo: string;
  externo?: boolean;
}) {
  return (
    <a
      href={href}
      {...(externo ? { target: '_blank', rel: 'noreferrer' } : {})}
      className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-border-strong bg-panel px-3 text-sm font-medium text-text transition-colors hover:bg-surface sm:h-9"
    >
      <Icone size={15} />
      {rotulo}
    </a>
  );
}
