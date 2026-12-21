export function formatarMoeda(valor: string | number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number(valor));
}

export function formatarData(iso: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso));
}

export function formatarDataHora(iso: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function iniciais(nome: string) {
  const partes = nome.trim().split(/\s+/);
  const primeira = partes[0]?.[0] ?? '';
  const ultima = partes.length > 1 ? partes[partes.length - 1][0] : '';
  return (primeira + ultima).toUpperCase();
}

// "Mel", "Mel e Thor", "Mel, Thor e Bob"
export function juntarNomes(nomes: string[]) {
  return nomes.length < 2 ? (nomes[0] ?? '') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`;
}

// Links para ligar e abrir a conversa no WhatsApp. Sem código do país, considera Brasil
export function linksTelefone(telefone: string) {
  const digitos = telefone.replace(/\D/g, '');
  const completo = digitos.length <= 11 ? `55${digitos}` : digitos;
  return { ligar: `tel:+${completo}`, whatsapp: `https://wa.me/${completo}` };
}

// "qua., 3 de fev., 10:00"
export function formatarDiaHora(iso: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

// Valor de um campo de data e hora (aaaa-mm-ddThh:mm) no fuso da pessoa
export function paraDatetimeLocal(iso: string) {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
