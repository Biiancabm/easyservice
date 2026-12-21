import { formatarData } from '../lib/format';
import { DIAS_SEMANA, FREQUENCIAS, MAX_PASSEIOS, SEMANAS_NA_AGENDA, type Repeticao } from '../lib/repeticao';
import { Input } from './ui/Input';

const opcao = (marcada: boolean) =>
  `h-10 rounded-lg border text-[13px] font-medium transition-colors ${
    marcada
      ? 'border-primary bg-primary-soft text-primary-text'
      : 'border-border-strong bg-panel text-text-muted hover:bg-surface'
  }`;

// Passeio que se repete: de quanto em quanto tempo, em que dias e até quando
export function RepetirCampo({
  valor,
  onChange,
  inicio,
  datas,
  souPasseador,
}: {
  valor: Repeticao;
  onChange: (valor: Repeticao) => void;
  inicio: string; // campo de data e hora (vazio = ainda não escolheu)
  datas: Date[]; // as repetições calculadas, sem a primeira
  souPasseador: boolean; // para a repetição por um botão próprio
}) {
  const diaDoInicio = inicio ? new Date(inicio).getDay() : null;
  const total = datas.length + 1;

  function alternar(dia: number) {
    const dias = valor.dias.includes(dia) ? valor.dias.filter((d) => d !== dia) : [...valor.dias, dia];
    onChange({ ...valor, dias });
  }

  return (
    <div className="rounded-lg border border-border">
      <label className="flex cursor-pointer items-center gap-3 px-3.5 py-3 text-sm font-medium text-text">
        <input
          type="checkbox"
          checked={valor.ativa}
          onChange={(e) => onChange({ ...valor, ativa: e.target.checked })}
          className="h-4 w-4 rounded"
        />
        Repetir
      </label>
      {valor.ativa && (
        <div className="flex flex-col gap-4 border-t border-border px-3.5 py-3.5">
          {diaDoInicio === null ? (
            <p className="text-[13px] text-text-muted">Escolha primeiro a data e a hora.</p>
          ) : (
            <>
              <div role="group" aria-label="De quanto em quanto tempo" className="grid grid-cols-2 gap-2">
                {FREQUENCIAS.map(({ intervaloSemanas, nome }) => (
                  <button
                    key={intervaloSemanas}
                    type="button"
                    aria-pressed={valor.intervaloSemanas === intervaloSemanas}
                    onClick={() => onChange({ ...valor, intervaloSemanas })}
                    className={opcao(valor.intervaloSemanas === intervaloSemanas)}
                  >
                    {nome}
                  </button>
                ))}
              </div>
              <div>
                <p className="rotulo">Dias</p>
                <div className="grid grid-cols-7 gap-1">
                  {DIAS_SEMANA.map(({ curto, nome }, dia) => {
                    const fixo = dia === diaDoInicio;
                    const marcado = fixo || valor.dias.includes(dia);
                    return (
                      <button
                        key={dia}
                        type="button"
                        aria-pressed={marcado}
                        aria-label={fixo ? `${nome}, dia da data escolhida` : nome}
                        disabled={fixo}
                        onClick={() => alternar(dia)}
                        className={opcao(marcado)}
                      >
                        {curto}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <p className="rotulo">Até quando</p>
                <div role="group" aria-label="Até quando" className="grid grid-cols-2 gap-2">
                  {[false, true].map((semFim) => (
                    <button
                      key={String(semFim)}
                      type="button"
                      aria-pressed={valor.semFim === semFim}
                      onClick={() => onChange({ ...valor, semFim })}
                      className={opcao(valor.semFim === semFim)}
                    >
                      {semFim ? 'Sem data para acabar' : 'Até uma data'}
                    </button>
                  ))}
                </div>
              </div>
              {valor.semFim ? (
                <p className="text-[13px] text-text-muted">
                  As próximas {SEMANAS_NA_AGENDA} semanas já entram na agenda, e o app vai criando as seguintes.{' '}
                  {souPasseador
                    ? 'Para parar, abra um dos passeios e toque em “Parar repetição”.'
                    : 'Para parar, cancele um dos passeios e marque para cancelar também os próximos.'}
                </p>
              ) : (
                <Input
                  label="Último dia"
                  name="repetirAte"
                  type="date"
                  required
                  min={inicio.slice(0, 10)}
                  value={valor.ate}
                  onChange={(e) => onChange({ ...valor, ate: e.target.value })}
                />
              )}
              {!valor.semFim &&
                valor.ate &&
                (total > MAX_PASSEIOS ? (
                  <p role="alert" className="text-[13px] text-danger">
                    Dá para agendar até {MAX_PASSEIOS} passeios de uma vez. Escolha uma data final mais próxima ou deixe sem
                    data para acabar.
                  </p>
                ) : datas.length ? (
                  <p className="text-[13px] text-text-muted" aria-live="polite">
                    <span className="font-semibold text-text">{total} passeios</span>, o último em{' '}
                    {formatarData(datas[datas.length - 1].toISOString())}.
                  </p>
                ) : (
                  <p role="alert" className="text-[13px] text-danger">
                    Nenhum outro dia até essa data. Escolha uma data final mais distante.
                  </p>
                ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
