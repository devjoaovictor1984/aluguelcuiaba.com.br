'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, Lock, Plus, UserCheck } from 'lucide-react'
import { InputMoeda } from '@/components/inputs/input-mascarado'
import { FormInterveniente, type PessoaOpcaoInterveniente } from '@/components/crm/intervenientes/form-interveniente'
import { ListaIntervenientes, ResumoPartilha, type IntervenienteLinha } from '@/components/crm/intervenientes/lista-intervenientes'
import { formatarBRL, maskMoney, parseMoney } from '@/lib/formatters'
import type { IntervenienteInput } from '@/lib/contratos/intervenientes'
import { carregarInterveniente, removerInterveniente, salvarInterveniente, salvarParceria } from '../actions-intervenientes'

const moeda = (n: number) => maskMoney(String(Math.round(n * 100)))

export function IntervenientesSecao({ contratoId, linhas, pessoas, comissao, trava }: {
  contratoId: string
  linhas: IntervenienteLinha[]
  pessoas: PessoaOpcaoInterveniente[]
  comissao: { definida: number | null; sugerida: number; vigente: number; mostrarPix: boolean }
  trava: 'enviado' | 'assinado' | null
}) {
  const router = useRouter()
  const [aberto, setAberto] = useState<{ inicial: IntervenienteInput | null } | null>(null)
  const [valor, setValor] = useState(comissao.definida != null ? moeda(comissao.definida) : '')
  const [mostrarPix, setMostrarPix] = useState(comissao.mostrarPix)
  const [erro, setErro] = useState('')
  const [isPending, startTransition] = useTransition()

  const digitado = valor.trim() ? parseMoney(valor) : null
  const total = trava ? comissao.vigente : digitado ?? comissao.sugerida
  const mudou = digitado !== comissao.definida || mostrarPix !== comissao.mostrarPix
  const temComissao = linhas.some(l => l.participa_comissao)

  const rodar = (f: () => Promise<{ error?: string }>) => {
    setErro('')
    startTransition(async () => {
      const r = await f()
      if (r.error) setErro(r.error)
      else router.refresh()
    })
  }

  const editar = (id: string) => {
    setErro('')
    startTransition(async () => {
      const r = await carregarInterveniente(id)
      if (r.error || !r.dados) setErro(r.error ?? 'Não consegui abrir o interveniente.')
      else setAberto({ inicial: r.dados })
    })
  }

  const remover = (id: string) => {
    if (!confirm(`Remover ${linhas.find(l => l.id === id)?.nome ?? 'o interveniente'} deste contrato?`)) return
    rodar(() => removerInterveniente(id))
  }

  return (
    <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
            <UserCheck size={15} className="text-violet-600" /> Intervenientes anuentes
          </h2>
          <p className="text-xs text-gray-500">
            {linhas.length === 0
              ? 'Corretor ou imobiliária parceira que participou da intermediação. Opcional.'
              : 'Entram na qualificação, na cláusula de parceria e nas assinaturas do contrato.'}
          </p>
        </div>
        {trava ? (
          <span className="flex items-center gap-1 text-[11px] font-semibold text-gray-500 bg-gray-100 rounded-full px-2.5 py-1">
            <Lock size={11} /> {trava === 'assinado' ? 'Contrato assinado' : 'Em assinatura'}
          </span>
        ) : (
          <button type="button" onClick={() => setAberto({ inicial: null })} className="flex items-center gap-1 text-sm font-semibold text-violet-700 hover:bg-violet-50 px-3 py-2 rounded-lg">
            <Plus size={14} /> Adicionar interveniente
          </button>
        )}
      </div>

      {linhas.length > 0 && (
        <ListaIntervenientes linhas={linhas} comissaoTotal={total} podeRemover={!trava} ocupado={isPending} onEditar={editar} onRemover={remover} />
      )}

      {temComissao && (
        <>
          {!trava && (
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
              <div className="w-full sm:w-64">
                <label htmlFor="comissao-parceria" className="text-xs font-medium text-gray-600 block mb-1">Comissão de intermediação</label>
                <InputMoeda id="comissao-parceria" value={valor} onChange={setValor} placeholder={moeda(comissao.sugerida)}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm text-gray-900" />
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-800 cursor-pointer pb-2">
                <input type="checkbox" checked={mostrarPix} onChange={e => setMostrarPix(e.target.checked)} className="accent-violet-600" />
                Mostrar os dados Pix no contrato
              </label>
              {mudou && (
                <button type="button" disabled={isPending} onClick={() => rodar(() => salvarParceria(contratoId, { comissao_total: digitado, mostrar_pix: mostrarPix }))}
                  className="bg-violet-700 hover:bg-violet-800 disabled:opacity-50 text-white text-sm font-semibold px-4 py-2 rounded-lg">
                  Salvar comissão
                </button>
              )}
              <p className="w-full text-[11px] text-gray-500">
                Em branco, usa {formatarBRL(comissao.sugerida)}, calculado pelo aluguel e pela taxa. Seguro, multa, juros e encargos não entram.
              </p>
            </div>
          )}
          <ResumoPartilha linhas={linhas} comissaoTotal={total} />
        </>
      )}

      {erro && <p role="alert" className="flex items-center gap-2 text-sm text-red-700"><AlertCircle size={14} /> {erro}</p>}

      {aberto && (
        <FormInterveniente
          inicial={aberto.inicial}
          pessoas={pessoas}
          outros={linhas.filter(l => l.id !== aberto.inicial?.id).map(l => ({ cpf_cnpj: l.cpf_cnpj, percentual: l.comissao_percentual }))}
          somenteInternos={!!trava}
          onSalvar={async i => {
            const r = await salvarInterveniente(contratoId, i)
            if (r.error) return r
            setAberto(null)
            router.refresh()
          }}
          onFechar={() => setAberto(null)}
        />
      )}
    </section>
  )
}
