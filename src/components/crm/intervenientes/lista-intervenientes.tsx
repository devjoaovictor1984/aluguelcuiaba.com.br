'use client'

import { Pencil, Trash2 } from 'lucide-react'
import { formatarBRL } from '@/lib/formatters'
import {
  emCentavos, emReais, formatarDocumento, formatarPercentual, partilhar, rotuloParticipacao, STATUS_ASSINATURA, textoCreci,
  type Participacao, type StatusAssinatura, type TipoPessoaInterveniente,
} from '@/lib/contratos/intervenientes'

export interface IntervenienteLinha {
  id: string
  nome: string
  tipo_pessoa: TipoPessoaInterveniente
  cpf_cnpj: string
  creci: string | null
  creci_uf: string | null
  participacao: Participacao
  participacao_descricao: string | null
  participa_comissao: boolean
  comissao_percentual: number
  assinatura_obrigatoria: boolean
  assinatura?: StatusAssinatura
}

const partilhaDe = (linhas: IntervenienteLinha[], comissaoTotal: number) => partilhar(
  emCentavos(comissaoTotal),
  linhas.filter(l => l.participa_comissao).map(l => ({ id: l.id, percentual: l.comissao_percentual })),
)

/** Cartões dos intervenientes. A mesma lista no contrato novo e no existente. */
export function ListaIntervenientes({ linhas, comissaoTotal, podeRemover = true, ocupado = false, onEditar, onRemover }: {
  linhas: IntervenienteLinha[]
  comissaoTotal: number
  podeRemover?: boolean
  ocupado?: boolean
  onEditar: (id: string) => void
  onRemover: (id: string) => void
}) {
  const p = partilhaDe(linhas, comissaoTotal)
  return (
    <ul className="space-y-2">
      {linhas.map(l => {
        const cota = p.cotas.find(c => c.id === l.id)
        const st = l.assinatura ? STATUS_ASSINATURA[l.assinatura] : null
        return (
          <li key={l.id} className="rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1 basis-52">
              <p className="text-sm font-semibold text-gray-900 break-words">{l.nome}</p>
              <p className="text-[11px] text-gray-500">
                {rotuloParticipacao(l)} · {l.tipo_pessoa === 'pj' ? 'CNPJ' : 'CPF'} {formatarDocumento(l.cpf_cnpj)}
                {textoCreci(l.creci, l.creci_uf) ? ` · ${textoCreci(l.creci, l.creci_uf)}` : ''}
              </p>
            </div>
            <div className="text-xs text-gray-700 tabular-nums">
              {cota
                ? <><span className="font-semibold">{formatarPercentual(cota.percentual)}</span> · {p.erro ? '—' : formatarBRL(emReais(cota.centavos))}</>
                : <span className="text-gray-400">Sem comissão</span>}
            </div>
            {st && (
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${st.cls}`}>
                {st.label}{l.assinatura_obrigatoria ? '' : ' · facultativa'}
              </span>
            )}
            {!st && !l.assinatura_obrigatoria && <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">Assinatura facultativa</span>}
            <span className="flex items-center gap-1 ml-auto">
              <button type="button" onClick={() => onEditar(l.id)} disabled={ocupado} aria-label={`Editar ${l.nome}`} className="p-2 text-gray-400 hover:text-violet-700 disabled:opacity-40"><Pencil size={14} /></button>
              {podeRemover && (
                <button type="button" onClick={() => onRemover(l.id)} disabled={ocupado} aria-label={`Remover ${l.nome}`} className="p-2 text-gray-400 hover:text-rose-600 disabled:opacity-40"><Trash2 size={14} /></button>
              )}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/** Partilha ao vivo. A parte da administradora é sempre o restante. */
export function ResumoPartilha({ linhas, comissaoTotal }: { linhas: IntervenienteLinha[]; comissaoTotal: number }) {
  const participantes = linhas.filter(l => l.participa_comissao)
  if (participantes.length === 0) return null
  const p = partilhaDe(linhas, comissaoTotal)
  const linha = (rotulo: string, percentual: number, centavos: number, forte = false) => (
    <div className={`flex items-baseline justify-between gap-3 text-sm ${forte ? 'font-bold text-violet-900' : 'text-gray-700'}`}>
      <span className="min-w-0 break-words">{rotulo}</span>
      <span className="tabular-nums whitespace-nowrap">{formatarPercentual(percentual)} · {formatarBRL(emReais(centavos))}</span>
    </div>
  )
  return (
    <div className="bg-violet-50 border border-violet-100 rounded-xl p-4 space-y-1.5" aria-live="polite">
      <p className="text-xs font-semibold text-violet-800 mb-1">Divisão da comissão de intermediação</p>
      {p.erro ? (
        <p className="text-sm font-semibold text-red-700">{p.erro}</p>
      ) : p.totalCentavos <= 0 ? (
        <p className="text-sm text-amber-800">Informe o valor da comissão para ver a divisão.</p>
      ) : (
        <>
          {linha('Imobiliária administradora (restante)', p.administradora.percentual, p.administradora.centavos)}
          {p.cotas.map(c => <div key={c.id}>{linha(participantes.find(l => l.id === c.id)?.nome ?? '', c.percentual, c.centavos)}</div>)}
          <div className="border-t border-violet-200 pt-1.5">{linha('Total', 100, p.totalCentavos, true)}</div>
        </>
      )}
    </div>
  )
}
