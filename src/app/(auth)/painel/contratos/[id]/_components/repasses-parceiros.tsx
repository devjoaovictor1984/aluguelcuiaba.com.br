'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Copy, HandCoins, Loader2, Paperclip, X } from 'lucide-react'
import { InputMoeda } from '@/components/inputs/input-mascarado'
import { formatarBRL, formatarData, maskMoney, parseMoney } from '@/lib/formatters'
import { emReais, SITUACAO_REPASSE, TIPOS_PIX, type RepasseCalculado } from '@/lib/contratos/intervenientes'
import type { MovimentoDetalhe } from '@/lib/contratos/intervenientes-repasses'
import {
  cancelarRepasse, dadosParaRepasse, estornarMovimento, registrarRecebimentoParcial, registrarRepasse, urlComprovanteRepasse,
} from '../actions-intervenientes'

const inputCls = 'w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm text-gray-900'
const brl = (c: number) => formatarBRL(emReais(c))
const hojeIso = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10)

type Dialogo =
  | { tipo: 'repasse'; item: RepasseCalculado; chave: string }
  | { tipo: 'parcial'; chave: string }
  | { tipo: 'estorno'; movimento: MovimentoDetalhe }
  | { tipo: 'cancelar'; item: RepasseCalculado }

/** Repasse aos parceiros, um a um. Registra o que já foi pago; não transfere. */
export function RepassesParceiros({ contratoId, itens, nomes, prazos, movimentos, primeiroAluguel }: {
  contratoId: string
  itens: RepasseCalculado[]
  nomes: Record<string, string>
  prazos: Record<string, string | null>
  movimentos: MovimentoDetalhe[]
  primeiroAluguel: { aberto: boolean; vencido: boolean; valor: number; recebidoParcial: number } | null
}) {
  const router = useRouter()
  const [dialogo, setDialogo] = useState<Dialogo | null>(null)
  const [erro, setErro] = useState('')
  const [isPending, startTransition] = useTransition()
  const estornados = new Set(movimentos.map(m => m.estorna_id).filter(Boolean))

  const reativar = (id: string) => startTransition(async () => {
    const r = await cancelarRepasse(id, '', true)
    if (r.error) setErro(r.error)
    else router.refresh()
  })

  const abrirComprovante = (id: string) => startTransition(async () => {
    const r = await urlComprovanteRepasse(id)
    if (r.url) window.open(r.url, '_blank', 'noopener,noreferrer')
    else setErro(r.error ?? 'Não consegui abrir o comprovante.')
  })

  return (
    <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold text-gray-900 flex items-center gap-1.5"><HandCoins size={15} className="text-violet-600" /> Repasse da comissão aos parceiros</h2>
          <p className="text-xs text-gray-500">Libera conforme o primeiro aluguel é recebido. O sistema não faz o Pix: registre aqui depois de transferir.</p>
        </div>
        {primeiroAluguel?.aberto && (
          <button type="button" onClick={() => setDialogo({ tipo: 'parcial', chave: crypto.randomUUID() })} className="text-sm font-semibold text-violet-700 hover:bg-violet-50 px-3 py-2 rounded-lg">
            Registrar recebimento parcial
          </button>
        )}
      </div>

      {primeiroAluguel?.aberto && (
        <p className={`text-xs rounded-lg px-3 py-2 ${primeiroAluguel.vencido ? 'bg-amber-50 text-amber-900' : 'bg-gray-50 text-gray-600'}`}>
          Primeiro aluguel {primeiroAluguel.vencido ? 'vencido e não quitado' : 'ainda em aberto'}
          {primeiroAluguel.recebidoParcial > 0 ? `: entraram ${formatarBRL(primeiroAluguel.recebidoParcial)} de ${formatarBRL(primeiroAluguel.valor)}.` : '. Nada disponível para repasse.'}
        </p>
      )}

      {erro && <p role="alert" className="text-sm text-red-700">{erro}</p>}

      <ul className="space-y-3">
        {itens.map(r => {
          const st = SITUACAO_REPASSE[r.situacao]
          const meus = movimentos.filter(m => m.interveniente_id === r.id)
          const prazo = prazos[r.id]
          const atrasado = r.disponivelCentavos > 0 && !!prazo && prazo < hojeIso()
          return (
            <li key={r.id} className="rounded-xl border border-gray-100 p-3 space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-sm font-semibold text-gray-900 flex-1 min-w-0 break-words">{nomes[r.id]}</p>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
              </div>
              <dl className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                {([
                  ['Previsto', r.previstoCentavos], ['Recebido', r.recebidoCentavos], ['Disponível', r.disponivelCentavos],
                  ['Já repassado', r.repassadoCentavos], ['Saldo pendente', r.saldoCentavos],
                ] as const).map(([k, v]) => (
                  <div key={k}><dt className="text-gray-500">{k}</dt><dd className="font-semibold text-gray-900 tabular-nums">{brl(v)}</dd></div>
                ))}
              </dl>
              <p className="text-[11px] text-gray-500">
                {r.recebidoEm ? `Aluguel recebido em ${formatarData(r.recebidoEm)}` : 'Aluguel ainda não recebido'}
                {r.disponivelCentavos > 0 && prazo ? ` · repassar até ${formatarData(prazo)}` : ''}
                {r.repassadoEm ? ` · último repasse em ${formatarData(r.repassadoEm)}` : ''}
                {atrasado && <span className="font-semibold text-rose-700"> · prazo vencido</span>}
              </p>
              {r.excedenteCentavos > 0 && (
                <p className="flex items-start gap-1.5 text-xs bg-rose-50 text-rose-800 rounded-lg px-3 py-2">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" /> Foram repassados {brl(r.excedenteCentavos)} a mais do que o recebido. Confira o pagamento do primeiro aluguel.
                </p>
              )}

              {meus.length > 0 && (
                <details className="text-xs text-gray-700">
                  <summary className="cursor-pointer text-violet-700 font-semibold">Histórico ({meus.length})</summary>
                  <ul className="mt-1 space-y-1">
                    {meus.map(m => (
                      <li key={m.id} className="flex items-center gap-2 flex-wrap">
                        <span className={estornados.has(m.id) ? 'line-through text-gray-400' : ''}>
                          {formatarData(m.data)} · {m.tipo === 'estorno' ? 'Estorno de' : 'Repasse de'} {formatarBRL(m.valor)}
                        </span>
                        {m.observacao && <span className="text-gray-500 break-words">{m.observacao}</span>}
                        {m.documento_id && <button type="button" onClick={() => abrirComprovante(m.id)} className="flex items-center gap-1 text-violet-700 hover:underline"><Paperclip size={11} /> Comprovante</button>}
                        {m.tipo === 'repasse' && !estornados.has(m.id) && <button type="button" onClick={() => setDialogo({ tipo: 'estorno', movimento: m })} className="text-rose-600 hover:underline">Estornar</button>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              <div className="flex gap-2 flex-wrap">
                {r.disponivelCentavos > 0 && (
                  <button type="button" onClick={() => setDialogo({ tipo: 'repasse', item: r, chave: crypto.randomUUID() })} className="bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold px-3 py-2 rounded-lg">Registrar repasse</button>
                )}
                {r.situacao === 'cancelado'
                  ? <button type="button" onClick={() => reativar(r.id)} disabled={isPending} className="text-xs text-gray-600 hover:bg-gray-100 px-3 py-2 rounded-lg">Reativar repasse</button>
                  : r.situacao !== 'pago' && <button type="button" onClick={() => setDialogo({ tipo: 'cancelar', item: r })} className="text-xs text-gray-500 hover:text-rose-700 px-3 py-2 rounded-lg">Cancelar repasse</button>}
              </div>
            </li>
          )
        })}
      </ul>

      {movimentos.some(m => m.tipo === 'recebimento_parcial') && (
        <div className="text-xs text-gray-700 border-t border-gray-100 pt-3">
          <p className="font-semibold text-gray-800 mb-1">Recebimentos parciais do primeiro aluguel</p>
          <ul className="space-y-1">
            {movimentos.filter(m => m.tipo === 'recebimento_parcial').map(m => (
              <li key={m.id} className="flex items-center gap-2 flex-wrap">
                <span className={estornados.has(m.id) ? 'line-through text-gray-400' : ''}>{formatarData(m.data)} · {formatarBRL(m.valor)}</span>
                {m.observacao && <span className="text-gray-500 break-words">{m.observacao}</span>}
                {!estornados.has(m.id) && <button type="button" onClick={() => setDialogo({ tipo: 'estorno', movimento: m })} className="text-rose-600 hover:underline">Estornar</button>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {dialogo && (
        <DialogoRepasse contratoId={contratoId} dialogo={dialogo} nome={'item' in dialogo ? nomes[dialogo.item.id] : ''}
          onFechar={() => setDialogo(null)} onSucesso={() => { setDialogo(null); setErro(''); router.refresh() }} />
      )}
    </section>
  )
}

function DialogoRepasse({ contratoId, dialogo, nome, onFechar, onSucesso }: {
  contratoId: string; dialogo: Dialogo; nome: string; onFechar: () => void; onSucesso: () => void
}) {
  const [valor, setValor] = useState(dialogo.tipo === 'repasse' ? maskMoney(String(dialogo.item.disponivelCentavos)) : '')
  const [data, setData] = useState(hojeIso)
  const [texto, setTexto] = useState('')
  const [pix, setPix] = useState<Awaited<ReturnType<typeof dadosParaRepasse>> | null>(null)
  const [copiado, setCopiado] = useState(false)
  const [erro, setErro] = useState('')
  const [isPending, startTransition] = useTransition()
  const comValor = dialogo.tipo === 'repasse' || dialogo.tipo === 'parcial'

  const titulo = {
    repasse: `Registrar repasse para ${nome}`, parcial: 'Recebimento parcial do primeiro aluguel',
    estorno: 'Estornar lançamento', cancelar: `Cancelar repasse de ${nome}`,
  }[dialogo.tipo]

  const enviar = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setErro('')
    const arquivo = new FormData(e.currentTarget).get('file')
    startTransition(async () => {
      let r: { error?: string }
      if (dialogo.tipo === 'repasse') {
        const fd = new FormData()
        fd.set('interveniente_id', dialogo.item.id)
        fd.set('chave', dialogo.chave)
        fd.set('valor', String(parseMoney(valor)))
        fd.set('data', data)
        fd.set('observacao', texto)
        if (arquivo instanceof File) fd.set('file', arquivo)
        r = await registrarRepasse(fd)
      } else if (dialogo.tipo === 'parcial') {
        r = await registrarRecebimentoParcial({ contrato_id: contratoId, valor: parseMoney(valor), data, observacao: texto, chave: dialogo.chave })
      } else if (dialogo.tipo === 'estorno') {
        r = await estornarMovimento(dialogo.movimento.id, texto)
      } else {
        r = await cancelarRepasse(dialogo.item.id, texto)
      }
      if (r.error) setErro(r.error)
      else onSucesso()
    })
  }

  const verPix = (id: string) => startTransition(async () => {
    const r = await dadosParaRepasse(id)
    if (r.error) setErro(r.error)
    else setPix(r)
  })

  return (
    <div role="dialog" aria-modal="true" aria-label={titulo} className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4">
      <form onSubmit={enviar} className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[92vh] overflow-y-auto p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-base font-bold text-gray-900">{titulo}</h2>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="text-gray-400 hover:text-gray-600 p-1"><X size={18} /></button>
        </div>

        {dialogo.tipo === 'repasse' && (
          <div className="text-xs bg-gray-50 rounded-lg px-3 py-2 space-y-1">
            <p className="text-gray-700">Faça a transferência no seu banco e registre aqui. Disponível: <strong>{brl(dialogo.item.disponivelCentavos)}</strong>.</p>
            {!pix ? (
              <button type="button" onClick={() => verPix(dialogo.item.id)} disabled={isPending} className="text-violet-700 font-semibold hover:underline">Ver dados Pix</button>
            ) : pix.pix_chave ? (
              <div className="text-gray-800">
                <p className="break-all">
                  {TIPOS_PIX.find(t => t.valor === pix.pix_tipo)?.label}: <strong>{pix.pix_chave}</strong>
                  <button type="button" aria-label="Copiar chave Pix" onClick={() => navigator.clipboard.writeText(pix.pix_chave ?? '').then(() => setCopiado(true), () => setErro('Não consegui copiar.'))} className="ml-2 inline-flex items-center gap-1 text-violet-700"><Copy size={11} /> {copiado ? 'Copiada' : 'Copiar'}</button>
                </p>
                <p>{pix.beneficiario}{pix.documento ? ` · ${pix.documento}` : ''}</p>
                {pix.observacoes && <p className="text-gray-500 whitespace-pre-wrap">{pix.observacoes}</p>}
              </div>
            ) : <p className="text-amber-800">Chave Pix não informada no cadastro do interveniente.</p>}
          </div>
        )}
        {dialogo.tipo === 'estorno' && <p className="text-sm text-gray-600">O lançamento de {formatarBRL(dialogo.movimento.valor)} fica no histórico, marcado como estornado.</p>}
        {dialogo.tipo === 'cancelar' && <p className="text-sm text-gray-600">O parceiro deixa de ter valor a receber neste contrato. O que já foi repassado continua registrado.</p>}

        {comValor && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="rep-valor" className="text-xs font-medium text-gray-600 block mb-1">Valor *</label>
              <InputMoeda id="rep-valor" value={valor} onChange={setValor} className={inputCls} />
            </div>
            <div>
              <label htmlFor="rep-data" className="text-xs font-medium text-gray-600 block mb-1">Data *</label>
              <input id="rep-data" type="date" value={data} max={hojeIso()} onChange={e => setData(e.target.value)} className={inputCls} required />
            </div>
          </div>
        )}
        {dialogo.tipo === 'repasse' && (
          <div>
            <label htmlFor="rep-file" className="text-xs font-medium text-gray-600 block mb-1">Comprovante Pix (PDF ou imagem)</label>
            <input id="rep-file" type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="text-xs text-gray-600" />
          </div>
        )}
        <div>
          <label htmlFor="rep-texto" className="text-xs font-medium text-gray-600 block mb-1">{comValor ? 'Observação' : 'Motivo *'}</label>
          <textarea id="rep-texto" value={texto} onChange={e => setTexto(e.target.value)} rows={2} maxLength={500} required={!comValor} className={`${inputCls} resize-y`} />
        </div>

        {erro && <p role="alert" className="text-sm text-red-700">{erro}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onFechar} disabled={isPending} className="text-sm text-gray-500 px-4 py-2 rounded-lg hover:bg-gray-100">Voltar</button>
          <button type="submit" disabled={isPending} className={`flex items-center gap-2 disabled:opacity-50 text-white text-sm font-semibold px-5 py-2 rounded-lg ${comValor ? 'bg-violet-700 hover:bg-violet-800' : 'bg-rose-600 hover:bg-rose-700'}`}>
            {isPending && <Loader2 size={14} className="animate-spin" />}
            {comValor ? 'Registrar' : dialogo.tipo === 'estorno' ? 'Estornar' : 'Cancelar repasse'}
          </button>
        </div>
      </form>
    </div>
  )
}
