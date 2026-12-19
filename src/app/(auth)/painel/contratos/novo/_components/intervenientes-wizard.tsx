'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { InputMoeda } from '@/components/inputs/input-mascarado'
import { FormInterveniente, type PessoaOpcaoInterveniente } from '@/components/crm/intervenientes/form-interveniente'
import { ListaIntervenientes, ResumoPartilha, type IntervenienteLinha } from '@/components/crm/intervenientes/lista-intervenientes'
import { formatarBRL, parseMoney } from '@/lib/formatters'
import type { IntervenienteInput } from '@/lib/contratos/intervenientes'

/** Intervenientes do contrato que ainda não foi criado. O `chave` é só da tela. */
export interface IntervenientesRascunho {
  lista: Array<IntervenienteInput & { chave: string }>
  comissao: string
  mostrarPix: boolean
}

export const INTERVENIENTES_VAZIO: IntervenientesRascunho = { lista: [], comissao: '', mostrarPix: false }

/** Para o rascunho do navegador: sem documento e sem Pix, que não ficam em localStorage. */
export const semDadosSensiveis = (r: IntervenientesRascunho): IntervenientesRascunho => ({
  ...r,
  lista: r.lista.map(i => ({
    ...i, cpf_cnpj: '', rg: null, representante_cpf: null,
    pix_tipo: null, pix_chave: null, beneficiario_nome: null, beneficiario_documento: null, beneficiario_autorizado: false,
    observacoes_repasse: null,
  })),
})

const paraLinha = (i: IntervenienteInput & { chave: string }): IntervenienteLinha => ({
  id: i.chave, nome: i.nome, tipo_pessoa: i.tipo_pessoa, cpf_cnpj: i.cpf_cnpj, creci: i.creci ?? null, creci_uf: i.creci_uf ?? null,
  participacao: i.participacao, participacao_descricao: i.participacao_descricao ?? null,
  participa_comissao: i.participa_comissao, comissao_percentual: i.comissao_percentual, assinatura_obrigatoria: i.assinatura_obrigatoria,
})

export function IntervenientesWizard({ valor, onChange, pessoas, sugerida }: {
  valor: IntervenientesRascunho
  onChange: (v: IntervenientesRascunho) => void
  pessoas: PessoaOpcaoInterveniente[]
  /** Comissão calculada do aluguel e da taxa já digitados. */
  sugerida: number
}) {
  const [editando, setEditando] = useState<string | 'novo' | null>(null)
  const total = valor.comissao.trim() ? parseMoney(valor.comissao) : sugerida
  const linhas = valor.lista.map(paraLinha)
  const temComissao = linhas.some(l => l.participa_comissao)
  const semDocumento = valor.lista.filter(i => !i.cpf_cnpj)

  const salvar = (i: IntervenienteInput) => {
    onChange({
      ...valor,
      lista: editando === 'novo'
        ? [...valor.lista, { ...i, chave: crypto.randomUUID() }]
        : valor.lista.map(x => (x.chave === editando ? { ...i, chave: x.chave } : x)),
    })
    setEditando(null)
  }

  return (
    <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-base font-semibold text-gray-900">Intervenientes anuentes</h2>
          <p className="text-xs text-gray-500">Opcional. Corretor ou imobiliária que participou da intermediação, sem virar parte nem testemunha.</p>
        </div>
        <button type="button" onClick={() => setEditando('novo')} className="flex items-center gap-1 text-sm font-semibold text-violet-700 hover:bg-violet-50 px-3 py-2 rounded-lg">
          <Plus size={14} /> Adicionar interveniente
        </button>
      </div>

      {linhas.length > 0 && (
        <>
          <ListaIntervenientes linhas={linhas} comissaoTotal={total} onEditar={setEditando}
            onRemover={id => onChange({ ...valor, lista: valor.lista.filter(i => i.chave !== id) })} />
          {semDocumento.length > 0 && (
            <p className="text-xs bg-amber-50 text-amber-900 rounded-lg px-3 py-2">
              O rascunho não guarda CPF, CNPJ nem Pix. Edite {semDocumento.map(i => i.nome).join(', ')} e preencha de novo.
            </p>
          )}
          {temComissao && (
            <div className="space-y-3">
              <div className="sm:w-72">
                <label htmlFor="comissao-intermediacao" className="text-xs font-medium text-gray-600 block mb-1">Comissão de intermediação</label>
                <InputMoeda id="comissao-intermediacao" value={valor.comissao} onChange={v => onChange({ ...valor, comissao: v })}
                  placeholder={formatarBRL(sugerida).replace(/^R\$\s*/, '')}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm text-gray-900" />
                <p className="text-[11px] text-gray-500 mt-1">Em branco, usa {formatarBRL(sugerida)}, calculado pelo aluguel e pela taxa. Seguro e encargos não entram.</p>
              </div>
              <ResumoPartilha linhas={linhas} comissaoTotal={total} />
              <label className="flex items-center gap-2 text-sm text-gray-800 cursor-pointer">
                <input type="checkbox" checked={valor.mostrarPix} onChange={e => onChange({ ...valor, mostrarPix: e.target.checked })} className="accent-violet-600" />
                Mostrar os dados Pix no contrato
              </label>
            </div>
          )}
        </>
      )}

      {editando && (
        <FormInterveniente
          inicial={editando === 'novo' ? null : { ...valor.lista.find(i => i.chave === editando) }}
          pessoas={pessoas}
          outros={valor.lista.filter(i => i.chave !== editando).map(i => ({ cpf_cnpj: i.cpf_cnpj, percentual: i.comissao_percentual }))}
          onSalvar={salvar}
          onFechar={() => setEditando(null)}
        />
      )}
    </section>
  )
}
