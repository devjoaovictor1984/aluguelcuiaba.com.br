'use client'

import { useId, useState, useTransition } from 'react'
import { AlertCircle, Loader2, X } from 'lucide-react'
import { InputCpfCnpj, InputPercentual, InputTelefone } from '@/components/inputs/input-mascarado'
import { maskCpfCnpj, maskTelefone, parsePercentual } from '@/lib/formatters'
import {
  beneficiarioEhTerceiro, normalizarInterveniente, PARTICIPACOES, soDigitos, TIPOS_PIX, UFS, validarInterveniente,
  type IntervenienteInput, type Participacao, type TipoPixInterveniente,
} from '@/lib/contratos/intervenientes'
import { dadosPessoaParaInterveniente } from '@/app/(auth)/painel/contratos/[id]/actions-intervenientes'

export interface PessoaOpcaoInterveniente { id: string; nome: string; cpf_cnpj: string | null }

const inputCls = 'w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm text-gray-900 disabled:bg-gray-50 disabled:text-gray-500'

type Form = {
  [K in keyof Omit<IntervenienteInput, 'comissao_percentual' | 'prazo_repasse_dias_uteis'>]-?: NonNullable<IntervenienteInput[K]>
} & { comissao_percentual: string; prazo_repasse_dias_uteis: string }

const paraForm = (i?: Partial<IntervenienteInput> | null): Form => ({
  id: i?.id ?? '', pessoa_id: i?.pessoa_id ?? '', salvar_no_cadastro: i?.salvar_no_cadastro ?? !i?.id,
  tipo_pessoa: i?.tipo_pessoa ?? 'pf', nome: i?.nome ?? '', nome_fantasia: i?.nome_fantasia ?? '',
  cpf_cnpj: maskCpfCnpj(i?.cpf_cnpj ?? ''), rg: i?.rg ?? '', creci: i?.creci ?? '', creci_uf: i?.creci_uf ?? '',
  representante_nome: i?.representante_nome ?? '', representante_cpf: maskCpfCnpj(i?.representante_cpf ?? ''),
  telefone: maskTelefone(i?.telefone ?? ''), email: i?.email ?? '',
  participacao: i?.participacao ?? 'corretor_parceiro', participacao_descricao: i?.participacao_descricao ?? '',
  observacoes_internas: i?.observacoes_internas ?? '', assinatura_obrigatoria: i?.assinatura_obrigatoria ?? true,
  participa_comissao: i?.participa_comissao ?? false,
  comissao_percentual: i?.comissao_percentual ? String(i.comissao_percentual).replace('.', ',') : '',
  pix_tipo: i?.pix_tipo ?? ('' as TipoPixInterveniente), pix_chave: mascararChave(i?.pix_tipo, i?.pix_chave ?? ''),
  beneficiario_nome: i?.beneficiario_nome ?? '', beneficiario_documento: maskCpfCnpj(i?.beneficiario_documento ?? ''),
  beneficiario_autorizado: i?.beneficiario_autorizado ?? false,
  prazo_repasse_dias_uteis: i?.prazo_repasse_dias_uteis != null ? String(i.prazo_repasse_dias_uteis) : '',
  observacoes_repasse: i?.observacoes_repasse ?? '',
})

function mascararChave(tipo: string | null | undefined, v: string): string {
  if (tipo === 'cpf' || tipo === 'cnpj') return maskCpfCnpj(v)
  if (tipo === 'telefone') return maskTelefone(v)
  return v
}

const paraInput = (f: Form): IntervenienteInput => ({
  ...f,
  pix_tipo: f.pix_tipo || null,
  comissao_percentual: parsePercentual(f.comissao_percentual),
  prazo_repasse_dias_uteis: f.prazo_repasse_dias_uteis.trim() === '' ? null : Number(f.prazo_repasse_dias_uteis),
})

/**
 * Cadastro de um interveniente. Serve ao contrato novo (guarda em memória) e
 * ao existente (grava): quem decide é o `onSalvar`.
 */
export function FormInterveniente({ inicial, pessoas, outros, somenteInternos = false, onSalvar, onFechar }: {
  inicial?: Partial<IntervenienteInput> | null
  pessoas: PessoaOpcaoInterveniente[]
  /** Os demais do contrato: documento repetido e soma de percentuais. */
  outros: Array<{ cpf_cnpj: string; percentual: number }>
  /** Documento em assinatura ou assinado: só contato, Pix e anotações. */
  somenteInternos?: boolean
  onSalvar: (i: IntervenienteInput) => Promise<{ error?: string } | void> | { error?: string } | void
  onFechar: () => void
}) {
  const [f, setF] = useState<Form>(() => paraForm(inicial))
  const [busca, setBusca] = useState('')
  const [erro, setErro] = useState('')
  const [isPending, startTransition] = useTransition()
  const uid = useId()
  const pj = f.tipo_pessoa === 'pj'
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(a => ({ ...a, [k]: v }))
  const terceiro = beneficiarioEhTerceiro(f)
  const usado = outros.reduce((s, o) => s + o.percentual, 0)
  const restante = Math.max(0, Math.round((100 - usado) * 100) / 100)

  const trocarTipo = (tipo: 'pf' | 'pj') => setF(a => ({
    ...a, tipo_pessoa: tipo, cpf_cnpj: '', pessoa_id: '',
    participacao: tipo === 'pj' && a.participacao === 'corretor_parceiro' ? 'imobiliaria_parceira'
      : tipo === 'pf' && a.participacao === 'imobiliaria_parceira' ? 'corretor_parceiro' : a.participacao,
  }))

  /** `doc`: veio do CPF/CNPJ digitado, então o que já foi escrito na tela fica. */
  const escolherPessoa = (id: string, doc?: string) => {
    setErro('')
    startTransition(async () => {
      const r = await dadosPessoaParaInterveniente(id)
      if (r.error || !r.dados) { setErro(r.error ?? 'Pessoa não encontrada.'); return }
      const d = paraForm(r.dados)
      setF(a => {
        if (doc && soDigitos(a.cpf_cnpj) !== doc) return a
        const doContrato = {
          id: a.id, salvar_no_cadastro: false, assinatura_obrigatoria: a.assinatura_obrigatoria,
          participa_comissao: a.participa_comissao, comissao_percentual: a.comissao_percentual,
          prazo_repasse_dias_uteis: a.prazo_repasse_dias_uteis || d.prazo_repasse_dias_uteis,
          observacoes_internas: a.observacoes_internas, observacoes_repasse: a.observacoes_repasse,
        }
        if (!doc) return { ...d, ...doContrato }
        const temPix = a.pix_chave || a.beneficiario_nome || a.beneficiario_documento
        return {
          ...d, ...doContrato,
          nome: a.nome || d.nome, nome_fantasia: a.nome_fantasia || d.nome_fantasia, rg: a.rg || d.rg,
          ...(a.creci ? { creci: a.creci, creci_uf: a.creci_uf } : {}),
          ...(a.representante_nome || a.representante_cpf ? { representante_nome: a.representante_nome, representante_cpf: a.representante_cpf } : {}),
          telefone: a.telefone || d.telefone, email: a.email || d.email,
          ...(temPix ? {
            pix_tipo: a.pix_tipo, pix_chave: a.pix_chave, beneficiario_nome: a.beneficiario_nome,
            beneficiario_documento: a.beneficiario_documento, beneficiario_autorizado: a.beneficiario_autorizado,
          } : {}),
        }
      })
      setBusca('')
    })
  }

  const digitarDocumento = (v: string) => {
    const doc = soDigitos(v)
    const mudou = doc !== soDigitos(f.cpf_cnpj)
    // Outro documento é outra pessoa: solta o vínculo com o cadastro anterior.
    setF(a => ({ ...a, cpf_cnpj: v, ...(mudou && a.pessoa_id ? { pessoa_id: '', salvar_no_cadastro: true } : {}) }))
    if (!mudou || f.id || doc.length !== (pj ? 14 : 11)) return
    const p = pessoas.find(x => soDigitos(x.cpf_cnpj) === doc)
    if (p) escolherPessoa(p.id, doc)
  }

  const usarProprio = () => setF(a => ({
    ...a, beneficiario_nome: a.nome, beneficiario_documento: a.cpf_cnpj, beneficiario_autorizado: false,
    ...(a.pix_tipo ? {} : { pix_tipo: a.tipo_pessoa === 'pj' ? 'cnpj' as const : 'cpf' as const, pix_chave: a.cpf_cnpj }),
  }))

  const salvar = () => {
    setErro('')
    const limpo = normalizarInterveniente(paraInput(f))
    const e = validarInterveniente(limpo)
    if (e) { setErro(e); return }
    if (!somenteInternos) {
      if (outros.some(o => soDigitos(o.cpf_cnpj) === limpo.cpf_cnpj)) { setErro('Este CPF/CNPJ já está entre os intervenientes deste contrato.'); return }
      if (limpo.comissao_percentual > restante) { setErro(`Os outros parceiros já somam ${usado.toLocaleString('pt-BR')}%. Sobram ${restante.toLocaleString('pt-BR')}%.`); return }
    }
    startTransition(async () => {
      const r = await onSalvar(limpo)
      if (r?.error) setErro(r.error)
    })
  }

  const termo = busca.trim().toLowerCase()
  const achadas = termo.length < 2 ? [] : pessoas.filter(p =>
    p.nome.toLowerCase().includes(termo) || (soDigitos(termo).length > 2 && soDigitos(p.cpf_cnpj).includes(soDigitos(termo)))).slice(0, 8)

  const campo = (k: string, rotulo: string, el: React.ReactNode, cls = '') => (
    <div className={cls}>
      <label htmlFor={`${uid}-${k}`} className="text-xs font-medium text-gray-600 block mb-1">{rotulo}</label>
      {el}
    </div>
  )

  return (
    <div role="dialog" aria-modal="true" aria-labelledby={`${uid}-titulo`} className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4">
      <div className="w-full sm:max-w-2xl bg-white rounded-t-2xl sm:rounded-2xl shadow-xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-3">
          <h2 id={`${uid}-titulo`} className="text-base font-bold text-gray-900">{f.id ? 'Editar interveniente anuente' : 'Adicionar interveniente anuente'}</h2>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="text-gray-400 hover:text-gray-600 p-1"><X size={18} /></button>
        </div>

        <div className="px-5 pb-5 space-y-5">
          {somenteInternos && (
            <p className="text-xs bg-amber-50 text-amber-900 rounded-lg px-3 py-2">
              O contrato já foi para assinatura. Dá para mudar contato, dados de recebimento e anotações, que não alteram o documento.
            </p>
          )}

          <fieldset disabled={somenteInternos} className="space-y-3">
            {!f.id && (
              <div className="relative">
                {campo('busca', 'Usar pessoa já cadastrada', (
                  <input id={`${uid}-busca`} value={busca} onChange={e => setBusca(e.target.value)} className={inputCls} placeholder="Busque por nome ou CPF/CNPJ" autoComplete="off" />
                ))}
                {achadas.length > 0 && (
                  <ul className="mt-1 border border-gray-200 rounded-lg divide-y divide-gray-50 max-h-48 overflow-y-auto">
                    {achadas.map(p => (
                      <li key={p.id}>
                        <button type="button" onClick={() => escolherPessoa(p.id)} className="w-full text-left px-3 py-2 text-sm text-gray-800 hover:bg-violet-50">
                          {p.nome} <span className="text-xs text-gray-400">{maskCpfCnpj(p.cpf_cnpj ?? '')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {termo.length >= 2 && achadas.length === 0 && <p className="text-[11px] text-gray-500 mt-1">Ninguém encontrado. Preencha os dados abaixo.</p>}
              </div>
            )}

            <div className="flex gap-2" role="radiogroup" aria-label="Tipo de pessoa">
              {(['pf', 'pj'] as const).map(t => (
                <button key={t} type="button" role="radio" aria-checked={f.tipo_pessoa === t} onClick={() => f.tipo_pessoa !== t && trocarTipo(t)}
                  className={`flex-1 rounded-lg border py-2 text-sm font-semibold ${f.tipo_pessoa === t ? 'border-violet-600 bg-violet-50 text-violet-800' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
                  {t === 'pf' ? 'Pessoa física' : 'Pessoa jurídica'}
                </button>
              ))}
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              {campo('nome', pj ? 'Razão social *' : 'Nome completo *', <input id={`${uid}-nome`} value={f.nome} onChange={e => set('nome', e.target.value)} className={inputCls} />, 'sm:col-span-2')}
              {pj && campo('fantasia', 'Nome fantasia', <input id={`${uid}-fantasia`} value={f.nome_fantasia} onChange={e => set('nome_fantasia', e.target.value)} className={inputCls} />)}
              {campo('doc', pj ? 'CNPJ *' : 'CPF *', <InputCpfCnpj id={`${uid}-doc`} value={f.cpf_cnpj} maxLength={pj ? 18 : 14} onChange={digitarDocumento} className={inputCls} placeholder={pj ? '00.000.000/0000-00' : '000.000.000-00'} />)}
              {!pj && campo('rg', 'RG', <input id={`${uid}-rg`} value={f.rg} onChange={e => set('rg', e.target.value)} className={inputCls} />)}
              {campo('creci', pj ? 'CRECI jurídico (opcional)' : 'CRECI (opcional)', <input id={`${uid}-creci`} value={f.creci} onChange={e => set('creci', e.target.value)} className={inputCls} />)}
              {campo('uf', 'UF do CRECI (opcional)', (
                <select id={`${uid}-uf`} value={f.creci_uf} onChange={e => set('creci_uf', e.target.value)} className={inputCls}>
                  <option value="">—</option>
                  {UFS.map(u => <option key={u} value={u}>{u}</option>)}
                </select>
              ))}
              {pj && campo('rep', 'Representante legal *', <input id={`${uid}-rep`} value={f.representante_nome} onChange={e => set('representante_nome', e.target.value)} className={inputCls} />)}
              {pj && campo('repcpf', 'CPF do representante *', <InputCpfCnpj id={`${uid}-repcpf`} value={f.representante_cpf} maxLength={14} onChange={v => set('representante_cpf', v)} className={inputCls} />)}
              {campo('part', 'Tipo de participação *', (
                <select id={`${uid}-part`} value={f.participacao} onChange={e => set('participacao', e.target.value as Participacao)} className={inputCls}>
                  {PARTICIPACOES.filter(p => !p.so || p.so === f.tipo_pessoa).map(p => <option key={p.valor} value={p.valor}>{p.label}</option>)}
                </select>
              ))}
              {f.participacao === 'outro' && campo('partdesc', 'Qual participação? *', <input id={`${uid}-partdesc`} value={f.participacao_descricao} onChange={e => set('participacao_descricao', e.target.value)} className={inputCls} maxLength={80} />)}
            </div>
          </fieldset>

          <div className="grid sm:grid-cols-2 gap-3">
            {campo('tel', 'Telefone / WhatsApp', <InputTelefone id={`${uid}-tel`} value={f.telefone} onChange={v => set('telefone', v)} className={inputCls} />)}
            {campo('email', 'E-mail', <input id={`${uid}-email`} type="email" value={f.email} onChange={e => set('email', e.target.value)} className={inputCls} placeholder="Necessário para assinar pela plataforma" />)}
            {campo('obs', 'Observações internas (não saem no contrato)', <textarea id={`${uid}-obs`} value={f.observacoes_internas} onChange={e => set('observacoes_internas', e.target.value)} rows={2} className={`${inputCls} resize-y`} />, 'sm:col-span-2')}
          </div>

          <fieldset disabled={somenteInternos} className="space-y-2">
            <label className="flex items-start gap-2 text-sm text-gray-800 cursor-pointer">
              <input type="checkbox" checked={f.assinatura_obrigatoria} onChange={e => set('assinatura_obrigatoria', e.target.checked)} className="mt-1 accent-violet-600" />
              <span>
                Assinatura obrigatória para concluir o contrato
                <span className="block text-[11px] text-gray-500">Desmarcada, o contrato fecha quando as partes obrigatórias assinarem, e depois disso ele não pode mais assinar.</span>
              </span>
            </label>
            {!f.id && !f.pessoa_id && (
              <label className="flex items-center gap-2 text-sm text-gray-800 cursor-pointer">
                <input type="checkbox" checked={f.salvar_no_cadastro} onChange={e => set('salvar_no_cadastro', e.target.checked)} className="accent-violet-600" />
                Salvar também em Clientes, para usar em outros contratos
              </label>
            )}
          </fieldset>

          <div className="rounded-xl border border-gray-200 p-4 space-y-3">
            <label className="flex items-center gap-2 text-sm font-semibold text-gray-900 cursor-pointer">
              <input type="checkbox" checked={f.participa_comissao} disabled={somenteInternos} onChange={e => set('participa_comissao', e.target.checked)} className="accent-violet-600" />
              Participa da comissão de intermediação
            </label>
            {f.participa_comissao && (
              <div className="grid sm:grid-cols-2 gap-3">
                {campo('perc', `Percentual da comissão * (até ${restante.toLocaleString('pt-BR')}%)`, <InputPercentual id={`${uid}-perc`} value={f.comissao_percentual} disabled={somenteInternos} onChange={v => set('comissao_percentual', v)} className={inputCls} placeholder="" />)}
                {campo('prazo', 'Prazo de repasse em dias úteis *', <input id={`${uid}-prazo`} inputMode="numeric" value={f.prazo_repasse_dias_uteis} disabled={somenteInternos} onChange={e => set('prazo_repasse_dias_uteis', e.target.value.replace(/\D/g, '').slice(0, 2))} className={inputCls} />)}
                <div className="sm:col-span-2 flex items-center justify-between gap-2 pt-1">
                  <p className="text-xs font-semibold text-gray-700">Quem recebe o Pix</p>
                  <button type="button" onClick={usarProprio} className="text-xs font-semibold text-violet-700 hover:underline">O próprio interveniente</button>
                </div>
                {campo('bnome', 'Nome / razão social do beneficiário', <input id={`${uid}-bnome`} value={f.beneficiario_nome} onChange={e => set('beneficiario_nome', e.target.value)} className={inputCls} />)}
                {campo('bdoc', 'CPF/CNPJ do beneficiário', <InputCpfCnpj id={`${uid}-bdoc`} value={f.beneficiario_documento} onChange={v => set('beneficiario_documento', v)} className={inputCls} />)}
                {campo('ptipo', 'Tipo da chave Pix', (
                  <select id={`${uid}-ptipo`} value={f.pix_tipo} onChange={e => setF(a => ({ ...a, pix_tipo: e.target.value as TipoPixInterveniente, pix_chave: '' }))} className={inputCls}>
                    <option value="">—</option>
                    {TIPOS_PIX.map(t => <option key={t.valor} value={t.valor}>{t.label}</option>)}
                  </select>
                ))}
                {campo('pchave', 'Chave Pix', <input id={`${uid}-pchave`} value={f.pix_chave} disabled={!f.pix_tipo} onChange={e => set('pix_chave', mascararChave(f.pix_tipo, e.target.value))} className={inputCls} autoComplete="off" />)}
                {terceiro && (
                  <label className="sm:col-span-2 flex items-start gap-2 text-xs bg-amber-50 text-amber-900 rounded-lg px-3 py-2 cursor-pointer">
                    <input type="checkbox" checked={f.beneficiario_autorizado} onChange={e => set('beneficiario_autorizado', e.target.checked)} className="mt-0.5 accent-amber-600" />
                    <span>{f.nome || 'O interveniente'} autorizou expressamente o pagamento a {f.beneficiario_nome || 'este beneficiário'}. A data e o usuário ficam registrados.</span>
                  </label>
                )}
                {campo('robs', 'Observações do repasse (internas)', <textarea id={`${uid}-robs`} value={f.observacoes_repasse} onChange={e => set('observacoes_repasse', e.target.value)} rows={2} className={`${inputCls} resize-y`} />, 'sm:col-span-2')}
              </div>
            )}
          </div>

          {erro && (
            <p role="alert" className="flex items-start gap-2 bg-red-50 text-red-700 text-sm rounded-xl px-3 py-2.5">
              <AlertCircle size={15} className="shrink-0 mt-0.5" /> {erro}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={onFechar} disabled={isPending} className="text-sm text-gray-500 px-4 py-2 rounded-lg hover:bg-gray-100">Cancelar</button>
            <button type="button" onClick={salvar} disabled={isPending} className="flex items-center gap-2 bg-violet-700 hover:bg-violet-800 disabled:opacity-50 text-white text-sm font-semibold px-5 py-2 rounded-lg">
              {isPending && <Loader2 size={14} className="animate-spin" />} Salvar interveniente
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
