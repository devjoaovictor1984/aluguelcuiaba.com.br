'use client'

import { useState, useMemo, useTransition, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Home, User, Shield, DollarSign, Check, ArrowRight, ArrowLeft,
  AlertCircle, Loader2, FileSignature, Sofa, ShieldCheck, RotateCcw, X,
} from 'lucide-react'
import { useRascunhoLocal, tempoDesde } from '@/lib/hooks/rascunho-local'
import { criarContrato, type ContratoInput } from '../../actions'
import { vincularAnaliseAoContrato } from '../../../seguros/actions'
import { gerarParcelas, resumirParcelas, calcularComissao, calcularRepasse } from '@/lib/crm/calculos'
import { InputMoeda, InputPercentual } from '@/components/inputs/input-mascarado'
import { parseMoney, parsePercentual, formatarBRL } from '@/lib/formatters'
import { somarMeses } from '@/lib/contratos/reajuste'
import type { ImovelLite, PessoaLite, WizardState } from './wizard-types'
import { ESTADO_INICIAL, ETAPAS_LABELS } from './wizard-types'
import { IntervenientesWizard, INTERVENIENTES_VAZIO, semDadosSensiveis, type IntervenientesRascunho } from './intervenientes-wizard'
import { salvarIntervenientesDoNovoContrato } from '../../[id]/actions-intervenientes'
import { comissaoSugerida, normalizarInterveniente, partilhar, validarInterveniente } from '@/lib/contratos/intervenientes'

/** Cotação de fiança já aprovada, pronta pra vincular ao contrato. */
export interface CotacaoFianca {
  analiseId: string
  inquilinoId: string
  seguradoraSigla: string
  seguradoraNome: string
  limiteAprovado: number | null
  criadoEm: string
}

interface Props {
  imoveis: ImovelLite[]
  pessoas: PessoaLite[]
  templateDefaults?: {
    tipo_atuacao: 'administracao' | 'intermediacao' | 'direto'
    garantia_tipo: 'fiador' | 'caucao' | 'seguro_fianca' | 'sem_garantia'
  } | null
  cotacoesFianca?: CotacaoFianca[]
  /** Módulo de seguros liberado (hoje só admin). Esconde o atalho de cotar. */
  segurosHabilitado?: boolean
}

const ICONES_ETAPA = [Home, User, Sofa, Shield, DollarSign, Check]

const ETAPAS = ETAPAS_LABELS.map((label, i) => ({
  id: i + 1,
  label,
  icon: ICONES_ETAPA[i],
}))

const inputCls = "w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm text-gray-900"

/**
 * O wizard inteiro cabe num rascunho: fora o estado do formulário, só a
 * etapa em que a pessoa parou e as duas escolhas que mudam o comportamento
 * das etapas seguintes.
 */
interface RascunhoWizard {
  s: WizardState
  etapa: number
  cotacaoVinculada: string | null
  primeiroAluguelManual: boolean
  intervenientes?: IntervenientesRascunho
}

const CHAVE_RASCUNHO = 'wizard-contrato'

/** "2026-10-01" -> "01/10/2026". Vazio vira vazio, sem quebrar a tela. */
function fmtDataBr(iso: string): string {
  if (!iso) return ''
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

function fmtBRL(v: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)
}

function parseNumero(s: string): number {
  return parseMoney(s)
}

function formatarValorInicial(n: number | null | undefined): string {
  if (!n) return ''
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function WizardContrato({ imoveis, pessoas, templateDefaults, cotacoesFianca = [], segurosHabilitado = false }: Props) {
  const router = useRouter()
  const [etapa, setEtapa] = useState(1)
  // Cotação escolhida na etapa de garantia (chave: análise + seguradora).
  const [cotacaoVinculada, setCotacaoVinculada] = useState<string | null>(null)
  const [s, set] = useState<WizardState>(() => ({
    ...ESTADO_INICIAL,
    ...(templateDefaults ?? {}),
  }))

  // Cotações aprovadas do inquilino escolhido na etapa 2.
  const cotacoesDoInquilino = useMemo(
    () => cotacoesFianca.filter(c => c.inquilinoId === s.inquilino_id),
    [cotacoesFianca, s.inquilino_id],
  )

  const [intervenientes, setIntervenientes] = useState<IntervenientesRascunho>(INTERVENIENTES_VAZIO)
  // Contrato criado, mas os intervenientes falharam: não criar de novo.
  const [contratoCriadoId, setContratoCriadoId] = useState<string | null>(null)

  const [erro, setErro] = useState('')
  const [isPending, startTransition] = useTransition()


  const setField = <K extends keyof WizardState>(k: K, v: WizardState[K]) => {
    set(prev => ({ ...prev, [k]: v }))
  }

  // Marca se o usuário editou manualmente data_primeiro_aluguel — pra parar de
  // sobrescrever com o cálculo automático.
  const [primeiroAluguelManual, setPrimeiroAluguelManual] = useState(false)

  // ── Rascunho automático ──
  // O que foi digitado sobrevive a sair da página. Não restaura sozinho:
  // aparece um aviso pra retomar, senão um rascunho antigo cairia por cima
  // do tipo de contrato que a pessoa acabou de escolher no menu.
  const { rascunho, carregado, salvar: salvarRascunho, descartar } =
    useRascunhoLocal<RascunhoWizard>(CHAVE_RASCUNHO)
  const [avisoAberto, setAvisoAberto] = useState(true)

  const estadoInicial = useMemo(
    () => ({ ...ESTADO_INICIAL, ...(templateDefaults ?? {}) }),
    [templateDefaults],
  )
  // "Sujo" = tem algo que valha a pena guardar. Sem isto, abrir e fechar a
  // tela deixaria um rascunho vazio pra sempre oferecendo retomada.
  const sujo = !contratoCriadoId && (etapa > 1 || JSON.stringify(s) !== JSON.stringify(estadoInicial))

  useEffect(() => {
    if (!carregado || !sujo) return
    salvarRascunho({ s, etapa, cotacaoVinculada, primeiroAluguelManual, intervenientes: semDadosSensiveis(intervenientes) })
  }, [carregado, sujo, s, etapa, cotacaoVinculada, primeiroAluguelManual, intervenientes, salvarRascunho])

  // Fechar a aba ou dar F5 não passa pelo debounce — o navegador pergunta.
  useEffect(() => {
    if (!sujo) return
    const aoSair = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', aoSair)
    return () => window.removeEventListener('beforeunload', aoSair)
  }, [sujo])

  const retomarRascunho = () => {
    if (!rascunho) return
    set(rascunho.dados.s)
    setEtapa(rascunho.dados.etapa)
    setCotacaoVinculada(rascunho.dados.cotacaoVinculada)
    setPrimeiroAluguelManual(rascunho.dados.primeiroAluguelManual)
    setIntervenientes(rascunho.dados.intervenientes ?? INTERVENIENTES_VAZIO)
    setAvisoAberto(false)
  }

  // Só oferece retomar o que ainda não foi retomado nem sobrescrito nesta tela.
  const mostrarAviso = avisoAberto && !!rascunho && !sujo

  // Auto-calcula data_primeiro_aluguel sempre que data_inicio, dia_vencimento ou
  // garantia mudam. Regras de mercado:
  //  - seguro_fianca / fiador → 1 mês depois da entrada (no dia de vencimento)
  //  - caução                 → no mesmo mês da entrada (no dia de vencimento)
  //  - sem_garantia           → no mesmo mês da entrada (no dia de vencimento)
  useEffect(() => {
    if (primeiroAluguelManual) return
    // Em contrato importado a data não sai da entrada: quem escolhe é o
    // corretor, e é o mês em que a cobrança passa a ser feita aqui.
    if (s.importado) return
    if (!s.data_inicio || !s.dia_vencimento) return

    const dia = parseInt(s.dia_vencimento)
    if (!Number.isFinite(dia) || dia < 1 || dia > 31) return

    const inicio = new Date(s.data_inicio + 'T00:00:00')
    // Mês seguinte se seguro_fianca/fiador, mesmo mês caso contrário
    const adicionarMes = s.garantia_tipo === 'seguro_fianca' || s.garantia_tipo === 'fiador'
    const mesAlvo = inicio.getMonth() + (adicionarMes ? 1 : 0)
    const candidato = new Date(inicio.getFullYear(), mesAlvo, dia)
    const y = candidato.getFullYear()
    const m = String(candidato.getMonth() + 1).padStart(2, '0')
    const d = String(candidato.getDate()).padStart(2, '0')
    const iso = `${y}-${m}-${d}`
    if (iso !== s.data_primeiro_aluguel) {
      set(prev => ({ ...prev, data_primeiro_aluguel: iso }))
    }
  }, [s.data_inicio, s.dia_vencimento, s.garantia_tipo, s.importado, primeiroAluguelManual, s.data_primeiro_aluguel])

  /**
   * Contrato importado: término e quantas parcelas gerar.
   *
   * O prazo continua sendo o do instrumento assinado (30 meses, digamos),
   * e as parcelas nascem só do mês em que a cobrança passa pela
   * plataforma até o fim da vigência. Sem separar os dois, ou a ficha
   * mente sobre o prazo, ou o financeiro nasce com anos de atraso.
   */
  const prazoMeses = parseInt(s.duracao_meses) || 0
  const terminoImportado = s.data_inicio && prazoMeses > 0
    ? somarMeses(s.data_inicio, prazoMeses)
    : ''
  const parcelasImportado = (() => {
    if (!s.importado || !terminoImportado || !s.data_primeiro_aluguel) return 0
    const a = new Date(s.data_primeiro_aluguel + 'T00:00:00')
    const b = new Date(terminoImportado + 'T00:00:00')
    const meses = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth())
    return Math.max(0, meses)
  })()

  // Data do próximo reajuste: quando não escolhem uma, vale o aniversário do
  // contrato (+12 meses, a periodicidade legal). Deixar em branco custava o
  // aviso no painel — o contrato passava do aniversário sem ninguém ver.
  const dataReajuste = s.data_proximo_reajuste
    || (s.data_inicio ? somarMeses(s.data_inicio, 12) : '')

  const inquilinos    = useMemo(() => pessoas.filter(p => p.tipo === 'inquilino'),    [pessoas])
  const proprietarios = useMemo(() => pessoas.filter(p => p.tipo === 'proprietario'), [pessoas])
  const fiadores      = useMemo(() => pessoas.filter(p => p.tipo === 'fiador'),       [pessoas])

  const imovelSel = imoveis.find(i => i.id === s.imovel_id)

  // Pré-preenche proprietário e valor sugerido quando escolhe o imóvel
  const onEscolherImovel = (id: string) => {
    setField('imovel_id', id)
    const im = imoveis.find(x => x.id === id)
    if (im) {
      if (!s.valor_aluguel) setField('valor_aluguel', formatarValorInicial(im.preco))
      if (!s.proprietario_id && im.proprietario_id) setField('proprietario_id', im.proprietario_id)
    }
  }

  // Cálculo das parcelas em tempo real (preview na revisão)
  const previewParcelas = useMemo(() => {
    const valor = parseNumero(s.valor_aluguel)
    const duracao = parseInt(s.duracao_meses) || 0
    if (!valor || !duracao || !s.data_primeiro_aluguel) return []
    return gerarParcelas({
      duracao_meses: duracao,
      data_primeiro_aluguel: s.data_primeiro_aluguel,
      dia_vencimento: parseInt(s.dia_vencimento) || 1,
      valor_aluguel: valor,
      valor_seguro_fianca_mensal: parseNumero(s.valor_seguro_fianca_mensal),
      iptu_mensal: parseNumero(s.iptu_mensal),
      condominio_mensal: parseNumero(s.condominio_mensal),
      taxa_admin_tipo: s.taxa_admin_tipo,
      taxa_admin_valor: s.taxa_admin_tipo === 'percentual'
        ? parsePercentual(s.taxa_admin_valor)
        : parseMoney(s.taxa_admin_valor),
      taxa_admin_base: s.taxa_admin_base,
      primeira_parcela_cheia: s.primeira_parcela_cheia,
    })
  }, [s])

  const resumo = useMemo(() => resumirParcelas(previewParcelas), [previewParcelas])

  const comissaoIntermediacao = comissaoSugerida({
    valor_aluguel: parseNumero(s.valor_aluguel),
    taxa_admin_tipo: s.taxa_admin_tipo,
    taxa_admin_valor: s.taxa_admin_tipo === 'percentual' ? parsePercentual(s.taxa_admin_valor) : parseMoney(s.taxa_admin_valor),
    primeira_parcela_cheia: s.primeira_parcela_cheia,
  })
  const erroIntervenientes = (): string | null => {
    for (const i of intervenientes.lista) {
      const e = validarInterveniente(normalizarInterveniente(i))
      if (e) return `${i.nome || 'Interveniente'}: ${e}`
    }
    const p = partilhar(0, intervenientes.lista.map(i => ({ id: i.chave, percentual: i.comissao_percentual })))
    return p.erro
  }

  // Quebra de uma parcela típica — mostra na hora pra onde vai cada parte do
  // boleto. Usa os valores reais já digitados, não um exemplo fixo.
  const previaComissao = useMemo(() => {
    const aluguel = parseNumero(s.valor_aluguel)
    const encargos = parseNumero(s.iptu_mensal) + parseNumero(s.condominio_mensal)
    const seguro = parseNumero(s.valor_seguro_fianca_mensal)
    const taxa = s.taxa_admin_tipo === 'percentual'
      ? parsePercentual(s.taxa_admin_valor)
      : parseMoney(s.taxa_admin_valor)
    const comissao = calcularComissao(aluguel, s.taxa_admin_tipo, taxa, encargos, s.taxa_admin_base)
    return {
      base: s.taxa_admin_base === 'aluguel_encargos' ? aluguel + encargos : aluguel,
      encargos,
      seguro,
      comissao,
      total: aluguel + encargos + seguro,
      repasse: calcularRepasse(aluguel, encargos, comissao),
    }
  }, [s])

  // Validação por etapa
  const podeAvancar = (): string | null => {
    if (etapa === 1) {
      if (!s.imovel_id) return 'Escolha um imóvel.'
    }
    if (etapa === 2) {
      if (!s.inquilino_id) return 'Escolha o inquilino.'
      if (!s.proprietario_id) return 'Escolha o proprietário.'
    }
    if (etapa === 3) {
      // Perfil: validação leve — só checa que o pet não está com texto solto sem permitir
      if ((s.aceita_pet === 'nao') && s.pet_observacao.trim()) {
        // permitido — só observação informativa
      }
      // Mobília mobiliada sem inventário: aceita, mas o checklist do PDF avisará
    }
    if (etapa === 4) {
      if (s.garantia_tipo === 'fiador' && !s.fiador_id) return 'Escolha o fiador.'
      if (s.garantia_tipo === 'caucao' && !parseNumero(s.caucao_valor)) return 'Informe o valor da caução.'
      if (s.garantia_tipo === 'seguro_fianca') {
        if (!s.seguro_fianca_seguradora.trim()) return 'Informe a seguradora.'
        // O número da apólice NÃO trava aqui: a emissão sai depois da
        // contratação, e o contrato vai sendo montado enquanto isso. Quem
        // cobra é o checklist, antes de gerar o PDF pra assinatura.
      }
    }
    if (etapa === 5) {
      if (!parseNumero(s.valor_aluguel)) return 'Informe o valor do aluguel.'
      if (!s.data_inicio) return 'Informe a data de início.'
      if (!s.data_primeiro_aluguel) return 'Informe a data do 1º aluguel.'
      if (!parseInt(s.duracao_meses)) return 'Informe a duração em meses.'
      if (!parseInt(s.dia_vencimento)) return 'Informe o dia de vencimento.'
      if (s.importado) {
        if (s.data_primeiro_aluguel < s.data_inicio) {
          return 'A primeira parcela a cobrar aqui não pode ser anterior ao início do contrato.'
        }
        if (parcelasImportado <= 0) {
          return 'A primeira parcela a cobrar aqui cai depois do fim do contrato. Confira o início, a duração e o mês escolhido.'
        }
      }
      const e = erroIntervenientes()
      if (e) return e
    }
    return null
  }

  const avancar = () => {
    const e = podeAvancar()
    if (e) { setErro(e); return }
    setErro('')
    setEtapa(et => Math.min(et + 1, ETAPAS.length))
  }
  const voltar = () => { setErro(''); setEtapa(et => Math.max(et - 1, 1)) }

  const gravarIntervenientes = async (contratoId: string): Promise<boolean> => {
    if (intervenientes.lista.length === 0) return true
    const r = await salvarIntervenientesDoNovoContrato(
      contratoId,
      intervenientes.lista.map(i => normalizarInterveniente(i)),
      intervenientes.comissao.trim() ? parseMoney(intervenientes.comissao) : null,
      intervenientes.mostrarPix,
    )
    if (!r.error) return true
    setContratoCriadoId(contratoId)
    setErro(`O contrato foi criado, mas os intervenientes não foram salvos: ${r.error}`)
    return false
  }

  const salvar = () => {
    setErro('')
    const eInt = erroIntervenientes()
    if (eInt) { setErro(eInt); return }
    if (contratoCriadoId) {
      startTransition(async () => {
        if (!(await gravarIntervenientes(contratoCriadoId))) return
        router.push(`/painel/contratos/${contratoCriadoId}`)
        router.refresh()
      })
      return
    }
    const payload: ContratoInput = {
      imovel_id: s.imovel_id,
      inquilino_id: s.inquilino_id,
      proprietario_id: s.proprietario_id,
      valor_aluguel: parseNumero(s.valor_aluguel),
      valor_seguro_fianca_mensal: parseNumero(s.valor_seguro_fianca_mensal),
      valor_seguro_incendio_anual: parseNumero(s.valor_seguro_incendio_anual) || null,
      seguro_incendio_data: s.seguro_incendio_data || null,
      iptu_mensal: parseNumero(s.iptu_mensal),
      condominio_mensal: parseNumero(s.condominio_mensal),
      taxa_admin_tipo: s.taxa_admin_tipo,
      taxa_admin_valor: s.taxa_admin_tipo === 'percentual'
        ? parsePercentual(s.taxa_admin_valor)
        : parseMoney(s.taxa_admin_valor),
      taxa_admin_base: s.taxa_admin_base,
      primeira_parcela_cheia: s.primeira_parcela_cheia,
      garantia_tipo: s.garantia_tipo,
      fiador_id: s.garantia_tipo === 'fiador' ? s.fiador_id : null,
      caucao_valor: s.garantia_tipo === 'caucao' ? parseNumero(s.caucao_valor) : null,
      seguro_fianca_seguradora: s.garantia_tipo === 'seguro_fianca' ? s.seguro_fianca_seguradora : null,
      seguro_fianca_contratacao: s.garantia_tipo === 'seguro_fianca' ? s.seguro_fianca_contratacao : null,
      data_inicio: s.data_inicio,
      data_primeiro_aluguel: s.data_primeiro_aluguel,
      data_termino: s.data_termino || (s.importado ? terminoImportado : '') || null,
      importado: s.importado,
      parcelas_qtd: s.importado ? parcelasImportado : undefined,
      duracao_meses: parseInt(s.duracao_meses),
      dia_vencimento: parseInt(s.dia_vencimento),
      forma_pagamento: s.forma_pagamento,
      pagamento_antecipado: s.pagamento_antecipado,
      data_pagamento_antecipado: s.pagamento_antecipado
        ? (s.data_pagamento_antecipado || s.data_primeiro_aluguel)
        : null,
      observacoes: s.observacoes || null,
      clausulas_extras: s.clausulas_extras || null,
      indice_reajuste: s.indice_reajuste || null,
      data_proximo_reajuste: dataReajuste || null,
      finalidade: s.finalidade,
      tipo_atuacao: s.tipo_atuacao,
      intermediador_assina: s.intermediador_assina,
      tipo_mobilia: s.tipo_mobilia,
      tem_inventario_bens: s.tem_inventario_bens,
      aceita_pet: s.aceita_pet,
      pet_observacao: s.pet_observacao || null,
      aluguel_inclui_iptu: s.aluguel_inclui_iptu,
      aluguel_inclui_condominio: s.aluguel_inclui_condominio,
      aluguel_inclui_agua: s.aluguel_inclui_agua,
      aluguel_inclui_energia: s.aluguel_inclui_energia,
      aluguel_inclui_gas: s.aluguel_inclui_gas,
      aluguel_inclui_internet: s.aluguel_inclui_internet,
    }

    startTransition(async () => {
      const r = await criarContrato(payload)
      if (r.error) { setErro(r.error); return }

      // Liga a cotação ao contrato recém-criado: é o que faz o número da
      // apólice descer sozinho quando a seguradora emitir.
      if (cotacaoVinculada && r.id) {
        await vincularAnaliseAoContrato(cotacaoVinculada.split(':')[0], r.id)
      }

      // Contrato criado: o rascunho cumpriu o papel e sai do caminho.
      descartar()
      if (r.id && !(await gravarIntervenientes(r.id))) return
      router.push(`/painel/contratos/${r.id}`)
      router.refresh()
    })
  }

  return (
    <div className="max-w-4xl space-y-6 pb-10">
      {/* Rascunho de uma sessão anterior */}
      {mostrarAviso && rascunho && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-amber-900 flex items-center gap-1.5">
              <RotateCcw size={14} /> Você tem um contrato começado
            </p>
            <p className="text-[11px] text-amber-800 mt-0.5">
              Salvo automaticamente {tempoDesde(rascunho.salvoEm)}, na etapa{' '}
              <strong>{ETAPAS.find(e => e.id === rascunho.dados.etapa)?.label ?? rascunho.dados.etapa}</strong>.
              Retomar traz tudo de volta como estava.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={retomarRascunho}
              className="bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold px-3 py-2 rounded-lg"
            >
              Retomar
            </button>
            <button
              type="button"
              onClick={() => { descartar(); setAvisoAberto(false) }}
              className="text-amber-700 hover:text-amber-900 text-xs px-2 py-2 flex items-center gap-1"
              title="Descartar o rascunho"
            >
              <X size={13} /> Descartar
            </button>
          </div>
        </div>
      )}

      {/* Stepper */}
      <div className="flex items-center justify-between bg-white rounded-2xl border border-gray-100 shadow-sm p-3">
        {ETAPAS.map((et, i) => {
          const ativo = et.id === etapa
          const passado = et.id < etapa
          return (
            <div key={et.id} className="flex items-center flex-1">
              <div className="flex items-center gap-2">
                <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                  ativo ? 'bg-violet-700 text-white' :
                  passado ? 'bg-green-500 text-white' :
                  'bg-gray-100 text-gray-400'
                }`}>
                  {passado ? <Check size={14} /> : <et.icon size={13} />}
                </div>
                <span className={`text-xs font-medium ${ativo ? 'text-violet-700' : passado ? 'text-green-600' : 'text-gray-400'}`}>
                  {et.label}
                </span>
              </div>
              {i < ETAPAS.length - 1 && <div className={`flex-1 h-0.5 mx-2 ${passado ? 'bg-green-300' : 'bg-gray-100'}`} />}
            </div>
          )
        })}
      </div>

      {/* Etapa 1 — Imóvel */}
      {etapa === 1 && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-3">
          <h2 className="text-base font-semibold text-gray-900">Qual imóvel será locado?</h2>
          {imoveis.length === 0 ? (
            <div className="text-sm text-gray-500 py-6 text-center">
              Você ainda não tem imóveis cadastrados.
              <br />
              <Link href="/painel/anuncios/novo" className="text-violet-600 hover:underline">Cadastrar um imóvel →</Link>
            </div>
          ) : (
            <div className="space-y-2 max-h-[400px] overflow-y-auto">
              {(() => {
                const livres = imoveis.filter(im => !im.ocupado)
                const ocupados = imoveis.filter(im => im.ocupado)
                return (
                  <>
                    {livres.map(im => {
                      const sel = s.imovel_id === im.id
                      const bairro = Array.isArray(im.bairro) ? im.bairro[0] : im.bairro
                      return (
                        <button key={im.id} type="button" onClick={() => onEscolherImovel(im.id)}
                          className={`w-full text-left px-4 py-3 rounded-xl border-2 transition-colors ${
                            sel ? 'border-violet-700 bg-violet-50' : 'border-gray-100 hover:border-violet-300'
                          }`}>
                          <p className="text-sm font-semibold text-gray-900">{im.titulo}</p>
                          <p className="text-xs text-gray-500 mt-0.5">
                            {bairro?.nome ?? '—'}
                            {im.endereco_resumido && ` · ${im.endereco_resumido}`}
                            {' · '}
                            <span className="text-violet-700 font-medium">{fmtBRL(im.preco)}</span>
                          </p>
                        </button>
                      )
                    })}

                    {ocupados.length > 0 && (
                      <>
                        <div className="pt-3 mt-3 border-t border-gray-100">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 mb-2">
                            Indisponíveis ({ocupados.length}) — já com contrato ativo
                          </p>
                        </div>
                        {ocupados.map(im => {
                          const bairro = Array.isArray(im.bairro) ? im.bairro[0] : im.bairro
                          return (
                            <div
                              key={im.id}
                              className="w-full text-left px-4 py-3 rounded-xl border-2 border-gray-100 bg-gray-50 opacity-60 cursor-not-allowed"
                              title={`Imóvel já vinculado ao contrato ${im.contrato_vigente_codigo}`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <p className="text-sm font-semibold text-gray-700">{im.titulo}</p>
                                  <p className="text-xs text-gray-500 mt-0.5">
                                    {bairro?.nome ?? '—'}
                                    {im.endereco_resumido && ` · ${im.endereco_resumido}`}
                                  </p>
                                </div>
                                <span className="text-[10px] font-mono bg-amber-100 text-amber-800 px-2 py-0.5 rounded shrink-0">
                                  {im.contrato_vigente_codigo}
                                </span>
                              </div>
                            </div>
                          )
                        })}
                      </>
                    )}
                  </>
                )
              })()}
            </div>
          )}
        </section>
      )}

      {/* Etapa 2 — Pessoas */}
      {etapa === 2 && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-4">
          <h2 className="text-base font-semibold text-gray-900">Quem são as partes?</h2>

          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Inquilino *</label>
            <select value={s.inquilino_id} onChange={e => setField('inquilino_id', e.target.value)} className={inputCls}>
              <option value="">— escolha —</option>
              {inquilinos.map(p => <option key={p.id} value={p.id}>{p.nome}{p.cpf_cnpj ? ` (${p.cpf_cnpj})` : ''}</option>)}
            </select>
            {inquilinos.length === 0 && (
              <p className="text-xs text-amber-600 mt-1">
                Nenhum inquilino cadastrado. <Link href="/painel/clientes/novo" className="underline">Cadastrar agora →</Link>
              </p>
            )}
          </div>

          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Proprietário *</label>
            <select value={s.proprietario_id} onChange={e => setField('proprietario_id', e.target.value)} className={inputCls}>
              <option value="">— escolha —</option>
              {proprietarios.map(p => <option key={p.id} value={p.id}>{p.nome}{p.cpf_cnpj ? ` (${p.cpf_cnpj})` : ''}</option>)}
            </select>
            {proprietarios.length === 0 && (
              <p className="text-xs text-amber-600 mt-1">
                Nenhum proprietário cadastrado. <Link href="/painel/clientes/novo" className="underline">Cadastrar agora →</Link>
              </p>
            )}
            {imovelSel?.proprietario_id && s.proprietario_id === imovelSel.proprietario_id && (
              <p className="text-xs text-green-600 mt-1">✓ Proprietário pré-selecionado (vinculado a este imóvel)</p>
            )}
            {imovelSel && !imovelSel.proprietario_id && s.proprietario_id && (
              <p className="text-xs text-violet-600 mt-1">🔗 Este imóvel ficará vinculado a {proprietarios.find(p => p.id === s.proprietario_id)?.nome ?? 'esse proprietário'} após criar o contrato.</p>
            )}
          </div>
        </section>
      )}

      {/* Etapa 3 — Perfil (atuação, mobília, pet) */}
      {etapa === 3 && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-6">
          <h2 className="text-base font-semibold text-gray-900">Perfil do contrato</h2>

          {/* Finalidade do contrato */}
          <div>
            <p className="text-xs font-semibold text-gray-700 mb-2">Finalidade da locação</p>
            <div className="grid grid-cols-3 gap-2">
              {([
                { v: 'residencial', l: 'Residencial', d: 'Moradia' },
                { v: 'comercial',   l: 'Comercial',   d: 'Loja, sala, escritório' },
                { v: 'misto',       l: 'Misto',       d: 'Residencial + comercial' },
              ] as const).map(o => (
                <button key={o.v} type="button" onClick={() => setField('finalidade', o.v)}
                  className={`text-left px-3 py-2.5 rounded-xl border-2 transition-colors ${
                    s.finalidade === o.v ? 'border-violet-700 bg-violet-50' : 'border-gray-100 hover:border-violet-300'
                  }`}>
                  <p className={`text-sm font-medium ${s.finalidade === o.v ? 'text-violet-700' : 'text-gray-800'}`}>{o.l}</p>
                  <p className="text-[10px] text-gray-500 mt-0.5">{o.d}</p>
                </button>
              ))}
            </div>
            {s.finalidade !== 'residencial' && (
              <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2 mt-2">
                ⚠ As cláusulas atuais de objeto e destinação mencionam &ldquo;exclusivamente residencial&rdquo;.
                Ajuste-as no editor do contrato pra refletir o uso {s.finalidade === 'comercial' ? 'comercial' : 'misto'}.
              </p>
            )}
          </div>

          {/* Tipo de atuação */}
          <div>
            <p className="text-xs font-semibold text-gray-700 mb-2">Qual o seu papel nesta locação?</p>
            <div className="grid sm:grid-cols-3 gap-2">
              {([
                { v: 'administracao', l: 'Vou administrar', d: 'Cobro aluguel, presto contas, gerencio reparos.' },
                { v: 'intermediacao', l: 'Só intermediei',  d: 'Aproximei as partes; depois eles tocam direto.' },
                { v: 'direto',        l: 'Locação direta',  d: 'Sem corretor — contrato direto locador↔locatário.' },
              ] as const).map(o => (
                <button key={o.v} type="button" onClick={() => setField('tipo_atuacao', o.v)}
                  className={`text-left px-3 py-3 rounded-xl border-2 transition-colors ${
                    s.tipo_atuacao === o.v ? 'border-violet-700 bg-violet-50' : 'border-gray-100 hover:border-violet-300'
                  }`}>
                  <p className={`text-sm font-medium ${s.tipo_atuacao === o.v ? 'text-violet-700' : 'text-gray-800'}`}>{o.l}</p>
                  <p className="text-[11px] text-gray-500 mt-1">{o.d}</p>
                </button>
              ))}
            </div>
            {s.tipo_atuacao === 'intermediacao' && (
              <label className="flex items-center gap-2 mt-3 text-xs text-gray-700">
                <input type="checkbox" checked={s.intermediador_assina}
                  onChange={e => setField('intermediador_assina', e.target.checked)} />
                Intermediador assina o contrato como testemunha/parte
              </label>
            )}
          </div>

          {/* Mobília */}
          <div className="pt-4 border-t border-gray-100">
            <p className="text-xs font-semibold text-gray-700 mb-2">Como o imóvel é entregue?</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {([
                { v: 'sem',     l: 'Sem mobília'     },
                { v: 'semi',    l: 'Semi-mobiliado'  },
                { v: 'parcial', l: 'Parcial'         },
                { v: 'total',   l: '100% mobiliado'  },
              ] as const).map(o => (
                <button key={o.v} type="button" onClick={() => setField('tipo_mobilia', o.v)}
                  className={`px-3 py-2.5 rounded-xl border-2 text-sm font-medium transition-colors ${
                    s.tipo_mobilia === o.v ? 'border-violet-700 bg-violet-50 text-violet-700' : 'border-gray-100 text-gray-600 hover:border-violet-300'
                  }`}>
                  {o.l}
                </button>
              ))}
            </div>
            {s.tipo_mobilia !== 'sem' && (
              <p className="text-[11px] text-violet-700 bg-violet-50 border border-violet-200 rounded-lg p-2 mt-2">
                💡 Imóvel mobiliado: depois de criar o contrato, cadastre os bens em
                <strong> Inventário de bens</strong> (item a item). A lista entra automaticamente
                no PDF e fica conferível na devolução.
              </p>
            )}
          </div>

          {/* Pet */}
          <div className="pt-4 border-t border-gray-100">
            <p className="text-xs font-semibold text-gray-700 mb-2">O imóvel aceita pet?</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {([
                { v: 'nao',          l: 'Não aceita'        },
                { v: 'sim',          l: 'Sim, aceita'       },
                { v: 'autorizacao',  l: 'Com autorização'   },
                { v: 'condominio',   l: 'Conforme condomínio' },
              ] as const).map(o => (
                <button key={o.v} type="button" onClick={() => setField('aceita_pet', o.v)}
                  className={`px-3 py-2.5 rounded-xl border-2 text-sm font-medium transition-colors ${
                    s.aceita_pet === o.v ? 'border-violet-700 bg-violet-50 text-violet-700' : 'border-gray-100 text-gray-600 hover:border-violet-300'
                  }`}>
                  {o.l}
                </button>
              ))}
            </div>
            {s.aceita_pet !== 'nao' && (
              <div className="mt-3">
                <label className="text-xs font-medium text-gray-600 block mb-1">Observação (opcional)</label>
                <input value={s.pet_observacao} onChange={e => setField('pet_observacao', e.target.value)}
                  placeholder="Ex: 1 cachorro de pequeno porte" className={inputCls} />
              </div>
            )}
          </div>
        </section>
      )}

      {/* Etapa 4 — Garantia */}
      {etapa === 4 && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-4">
          <h2 className="text-base font-semibold text-gray-900">Qual a garantia do contrato?</h2>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {([
              { v: 'fiador',        l: 'Fiador'        },
              { v: 'caucao',        l: 'Caução'        },
              { v: 'seguro_fianca', l: 'Seguro fiança' },
              { v: 'sem_garantia',  l: 'Sem garantia'  },
            ] as const).map(g => (
              <button key={g.v} type="button" onClick={() => setField('garantia_tipo', g.v)}
                className={`px-3 py-3 rounded-xl border-2 text-sm font-medium transition-colors ${
                  s.garantia_tipo === g.v ? 'border-violet-700 bg-violet-50 text-violet-700' : 'border-gray-100 text-gray-600 hover:border-violet-300'
                }`}>
                {g.l}
              </button>
            ))}
          </div>

          {s.garantia_tipo === 'fiador' && (
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Fiador *</label>
              <select value={s.fiador_id} onChange={e => setField('fiador_id', e.target.value)} className={inputCls}>
                <option value="">— escolha —</option>
                {fiadores.map(p => <option key={p.id} value={p.id}>{p.nome}{p.cpf_cnpj ? ` (${p.cpf_cnpj})` : ''}</option>)}
              </select>
              {fiadores.length === 0 && (
                <p className="text-xs text-amber-600 mt-1">
                  Nenhum fiador cadastrado. <Link href="/painel/clientes/novo" className="underline">Cadastrar →</Link>
                </p>
              )}
            </div>
          )}

          {s.garantia_tipo === 'caucao' && (
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Valor da caução *</label>
              <InputMoeda value={s.caucao_valor} onChange={v => setField('caucao_valor', v)} className={inputCls} />
              <p className="text-[11px] text-gray-400 mt-0.5">Geralmente 3 aluguéis. Pode ser depositado em poupança vinculada.</p>
            </div>
          )}

          {s.garantia_tipo === 'seguro_fianca' && (
            <div className="space-y-3">
              {/* Cotações aprovadas deste inquilino — evita redigitar e
                  liga o contrato à análise que já existe no sistema. */}
              {cotacoesDoInquilino.length > 0 && (
                <div className="rounded-xl bg-violet-50 ring-1 ring-violet-100 p-3 space-y-2">
                  <p className="text-xs font-bold text-violet-900">
                    {cotacoesDoInquilino.length === 1
                      ? 'Há uma cotação aprovada para este inquilino'
                      : `Há ${cotacoesDoInquilino.length} cotações aprovadas para este inquilino`}
                  </p>
                  {cotacoesDoInquilino.map(c => {
                    const chave = `${c.analiseId}:${c.seguradoraSigla}`
                    const ativo = cotacaoVinculada === chave
                    return (
                      <button
                        key={chave}
                        type="button"
                        onClick={() => {
                          if (ativo) {
                            setCotacaoVinculada(null)
                            setField('seguro_fianca_seguradora', '')
                          } else {
                            setCotacaoVinculada(chave)
                            setField('seguro_fianca_seguradora', c.seguradoraNome)
                          }
                        }}
                        className={`w-full text-left rounded-lg px-3 py-2.5 ring-2 transition-colors ${
                          ativo ? 'ring-violet-600 bg-white' : 'ring-transparent bg-white/70 hover:ring-violet-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-gray-900">{c.seguradoraNome}</span>
                          {ativo && <Check size={15} className="text-violet-700 shrink-0" />}
                        </div>
                        <span className="text-[11px] text-gray-500">
                          {c.limiteAprovado != null && <>limite {formatarBRL(c.limiteAprovado)} · </>}
                          cotada em {new Date(c.criadoEm).toLocaleDateString('pt-BR')}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}

              {segurosHabilitado && s.inquilino_id && cotacoesDoInquilino.length === 0 && (
                <Link
                  href={`/painel/seguros/fianca/nova`}
                  target="_blank"
                  className="flex items-center justify-center gap-1.5 rounded-xl ring-1 ring-violet-200 bg-violet-50 hover:bg-violet-100 px-3 py-2.5 text-sm font-semibold text-violet-800"
                >
                  <ShieldCheck size={14} /> Cotar fiança agora
                </Link>
              )}

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-gray-600 block mb-1">Seguradora *</label>
                  <input value={s.seguro_fianca_seguradora} onChange={e => setField('seguro_fianca_seguradora', e.target.value)} placeholder="Porto Seguro, etc." className={inputCls} />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600 block mb-1">
                    Nº da contratação <span className="font-normal text-gray-400">(o que sai na hora)</span>
                  </label>
                  <input
                    value={s.seguro_fianca_contratacao}
                    onChange={e => setField('seguro_fianca_contratacao', e.target.value)}
                    placeholder="Ex: 227638"
                    className={inputCls}
                  />
                  <p className="text-[11px] text-violet-700 mt-1 leading-snug">
                    É o número que a intermediadora devolve ao fechar o seguro
                    (&quot;Contratação Seguro: 227638&quot;). A apólice não é pedida aqui:
                    a seguradora emite depois e manda por e-mail — o contrato já avisa isso.
                  </p>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Etapa 5 — Valores */}
      {etapa === 5 && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-5">
          <h2 className="text-base font-semibold text-gray-900">Valores e prazos</h2>

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Aluguel *</label>
              <InputMoeda value={s.valor_aluguel} onChange={v => setField('valor_aluguel', v)} className={inputCls} />
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Seguro fiança mensal</label>
              <InputMoeda value={s.valor_seguro_fianca_mensal} onChange={v => setField('valor_seguro_fianca_mensal', v)} className={inputCls} />
              <p className="text-[11px] text-gray-400 mt-0.5">Soma no boleto do inquilino</p>
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">IPTU mensal</label>
              <InputMoeda value={s.iptu_mensal} onChange={v => setField('iptu_mensal', v)} className={inputCls} />
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Condomínio mensal</label>
              <InputMoeda value={s.condominio_mensal} onChange={v => setField('condominio_mensal', v)} className={inputCls} />
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Seguro incêndio anual</label>
              <InputMoeda value={s.valor_seguro_incendio_anual} onChange={v => setField('valor_seguro_incendio_anual', v)} className={inputCls} />
              <p className="text-[11px] text-gray-400 mt-0.5">Pago 1x, não entra no boleto mensal</p>
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Data do seguro incêndio</label>
              <input type="date" value={s.seguro_incendio_data} onChange={e => setField('seguro_incendio_data', e.target.value)} className={inputCls} />
            </div>
          </div>

          {/* Cobertura do aluguel — encargos inclusos no pacote */}
          <div className="pt-3 border-t border-gray-50 space-y-2">
            <p className="text-xs font-medium text-gray-600">O aluguel já inclui no valor?</p>
            <p className="text-[11px] text-gray-400 -mt-1">
              Marca o que estiver embutido no aluguel. A cláusula 7 e 16 do contrato vão se adaptar.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
              {([
                { k: 'aluguel_inclui_iptu',       l: 'IPTU'                },
                { k: 'aluguel_inclui_condominio', l: 'Condomínio'          },
                { k: 'aluguel_inclui_agua',       l: 'Água'                },
                { k: 'aluguel_inclui_energia',    l: 'Energia elétrica'    },
                { k: 'aluguel_inclui_gas',        l: 'Gás'                 },
                { k: 'aluguel_inclui_internet',   l: 'Internet'            },
              ] as const).map(o => (
                <label key={o.k} className={`flex items-center gap-2 px-3 py-2 rounded-lg border-2 cursor-pointer text-xs font-medium transition-colors ${
                  s[o.k] ? 'border-violet-700 bg-violet-50 text-violet-700' : 'border-gray-100 text-gray-600 hover:border-violet-300'
                }`}>
                  <input type="checkbox" checked={s[o.k]}
                    onChange={e => setField(o.k, e.target.checked)}
                    className="accent-violet-700" />
                  {o.l}
                </label>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-gray-50 space-y-3">
            <p className="text-xs font-medium text-gray-600">Taxa de administração da imobiliária</p>

            <div className="grid grid-cols-2 gap-2">
              <button type="button"
                onClick={() => setField('taxa_admin_tipo', 'percentual')}
                className={`px-3 py-2 rounded-lg border-2 text-sm font-medium transition-colors ${
                  s.taxa_admin_tipo === 'percentual' ? 'border-violet-700 bg-violet-50 text-violet-700' : 'border-gray-100 text-gray-600 hover:border-violet-300'
                }`}>
                Percentual (%)
              </button>
              <button type="button"
                onClick={() => setField('taxa_admin_tipo', 'fixo')}
                className={`px-3 py-2 rounded-lg border-2 text-sm font-medium transition-colors ${
                  s.taxa_admin_tipo === 'fixo' ? 'border-violet-700 bg-violet-50 text-violet-700' : 'border-gray-100 text-gray-600 hover:border-violet-300'
                }`}>
                Valor fixo em R$
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="text-xs text-gray-500 block mb-1">
                  {s.taxa_admin_tipo === 'percentual'
                    ? `Quanto % sobre ${s.taxa_admin_base === 'aluguel_encargos' ? 'o pacote' : 'o aluguel'}?`
                    : 'Quanto em reais por parcela?'}
                </label>
                {s.taxa_admin_tipo === 'percentual' ? (
                  <InputPercentual value={s.taxa_admin_valor} onChange={v => setField('taxa_admin_valor', v)} className={inputCls} />
                ) : (
                  <InputMoeda value={s.taxa_admin_valor} onChange={v => setField('taxa_admin_valor', v)} className={inputCls} />
                )}
              </div>
              <div className="text-xs text-gray-500">
                {s.taxa_admin_tipo === 'percentual'
                  ? <>Incide sobre <strong>{fmtBRL(previaComissao.base)}</strong> ({s.taxa_admin_base === 'aluguel_encargos' ? 'aluguel + encargos' : 'só o aluguel'})</>
                  : <>Valor fixo por parcela, independente do aluguel</>}
                {' → comissão de '}
                <strong className="text-violet-700">{fmtBRL(previaComissao.comissao)}</strong>
              </div>
            </div>

            {/* Base da comissão — só faz diferença com percentual e encargos no boleto */}
            {s.taxa_admin_tipo === 'percentual' && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-gray-600">A taxa incide sobre o quê?</p>
                <div className="grid sm:grid-cols-2 gap-2">
                  {([
                    { k: 'aluguel',          t: 'Só o aluguel',        d: 'IPTU e condomínio passam inteiros pro proprietário' },
                    { k: 'aluguel_encargos', t: 'Aluguel + encargos',  d: 'Quando o valor negociado foi o pacote com IPTU e condomínio' },
                  ] as const).map(o => (
                    <button key={o.k} type="button"
                      onClick={() => setField('taxa_admin_base', o.k)}
                      className={`text-left px-3 py-2 rounded-lg border-2 transition-colors ${
                        s.taxa_admin_base === o.k ? 'border-violet-700 bg-violet-50' : 'border-gray-100 hover:border-violet-300'
                      }`}>
                      <span className={`block text-sm font-medium ${s.taxa_admin_base === o.k ? 'text-violet-700' : 'text-gray-700'}`}>{o.t}</span>
                      <span className="block text-[11px] text-gray-500 mt-0.5">{o.d}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Onde cada parte do boleto vai parar — a conta que o corretor confere */}
            <div className="rounded-lg bg-gray-50 border border-gray-100 p-3 text-xs space-y-1">
              <div className="flex justify-between text-gray-600">
                <span>Boleto do inquilino</span>
                <strong className="text-gray-900">{fmtBRL(previaComissao.total)}</strong>
              </div>
              <div className="flex justify-between text-gray-500">
                <span>− comissão da imobiliária</span>
                <span className="text-violet-700">{fmtBRL(previaComissao.comissao)}</span>
              </div>
              {previaComissao.seguro > 0 && (
                <div className="flex justify-between text-gray-500">
                  <span>− seguro fiança (seguradora)</span>
                  <span>{fmtBRL(previaComissao.seguro)}</span>
                </div>
              )}
              <div className="flex justify-between pt-1 border-t border-gray-200 text-gray-700">
                <span>= repasse ao proprietário</span>
                <strong className="text-green-700">{fmtBRL(previaComissao.repasse)}</strong>
              </div>
              {previaComissao.encargos > 0 && (
                <p className="text-[11px] text-gray-400 pt-1">
                  Inclui {fmtBRL(previaComissao.encargos)} de IPTU/condomínio — encargo do proprietário, a imobiliária só cobra junto.
                </p>
              )}
            </div>

            <label className="flex items-start gap-2 cursor-pointer p-3 rounded-lg border border-gray-100 hover:bg-gray-50">
              <input type="checkbox" checked={s.primeira_parcela_cheia} onChange={e => setField('primeira_parcela_cheia', e.target.checked)}
                className="w-4 h-4 rounded accent-violet-600 mt-0.5 shrink-0" />
              <span className="text-sm text-gray-700">
                <strong>1ª parcela 100% pra imobiliária</strong>
                <p className="text-xs text-gray-500 mt-0.5">No primeiro mês, todo o aluguel fica com a imobiliária (proprietário recebe R$ 0).</p>
              </span>
            </label>
          </div>

          {/* Contrato que já existe no papel */}
          <div className={`rounded-xl border p-3 mt-3 ${s.importado ? 'border-amber-200 bg-amber-50/60' : 'border-gray-100'}`}>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={s.importado}
                onChange={e => setField('importado', e.target.checked)}
                className="w-4 h-4 rounded accent-amber-600 mt-0.5 shrink-0"
              />
              <span className="text-sm text-gray-800">
                <strong>Contrato já assinado fora da plataforma</strong>
                <p className="text-xs text-gray-500 mt-0.5">
                  Para trazer um contrato antigo e poder fazer reajuste e termo
                  aditivo aqui. O prazo continua sendo o do contrato assinado, e
                  as parcelas começam no mês que você escolher.
                </p>
              </span>
            </label>

            {s.importado && (
              <div className="mt-2.5 pl-6 space-y-1.5 text-[11px] text-amber-900">
                <p>
                  Preencha <strong>Início</strong> e <strong>Duração</strong> com o que está no
                  contrato assinado, e <strong>1ª parcela</strong> com o primeiro mês que você vai
                  cobrar por aqui.
                </p>
                {terminoImportado && (
                  <p>
                    Vigência até <strong>{fmtDataBr(terminoImportado)}</strong>
                    {parcelasImportado > 0 && (
                      <> · serão geradas <strong>{parcelasImportado} parcela{parcelasImportado === 1 ? '' : 's'}</strong>, a partir de {fmtDataBr(s.data_primeiro_aluguel)}</>
                    )}
                  </p>
                )}
                <p className="text-amber-700">
                  Depois de salvar, anexe o PDF do contrato original em
                  &quot;Gerar contrato&quot; → contrato assinado.
                </p>
              </div>
            )}
          </div>

          <div className="grid sm:grid-cols-4 gap-3 pt-3 border-t border-gray-50">
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Início *</label>
              <input type="date" value={s.data_inicio} onChange={e => setField('data_inicio', e.target.value)} className={inputCls} />
              {s.importado && (
                <p className="text-[10px] text-gray-400 mt-0.5">Do contrato assinado, mesmo que no passado.</p>
              )}
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">
                {s.importado ? '1ª parcela a cobrar aqui *' : '1º aluguel *'}
                {!s.importado && !primeiroAluguelManual && s.data_primeiro_aluguel && (
                  <span className="text-violet-600 font-normal"> (automático)</span>
                )}
              </label>
              <input
                type="date"
                value={s.data_primeiro_aluguel}
                onChange={e => { setField('data_primeiro_aluguel', e.target.value); setPrimeiroAluguelManual(true) }}
                className={inputCls}
              />
              <p className="text-[10px] text-gray-400 mt-0.5">
                {s.importado
                  ? 'O primeiro mês que passa a ser cobrado pela plataforma. O que veio antes fica fora.'
                  : s.garantia_tipo === 'seguro_fianca' || s.garantia_tipo === 'fiador'
                    ? 'Com seguro fiança/fiador, o 1º aluguel vence 1 mês após a entrada.'
                    : 'Sem caução adicional, o 1º aluguel vence no mês da entrada.'}
                {primeiroAluguelManual && (
                  <button type="button" onClick={() => setPrimeiroAluguelManual(false)} className="text-violet-600 hover:underline ml-1">
                    voltar ao automático
                  </button>
                )}
              </p>
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Duração (meses) *</label>
              <input value={s.duracao_meses} onChange={e => setField('duracao_meses', e.target.value)} placeholder="12" className={inputCls} />
              {s.importado && (
                <p className="text-[10px] text-gray-400 mt-0.5">O prazo do contrato assinado, não o que falta.</p>
              )}
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Dia vencimento *</label>
              <input value={s.dia_vencimento} onChange={e => setField('dia_vencimento', e.target.value)} placeholder="5" className={inputCls} />
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Forma pagamento</label>
              <select value={s.forma_pagamento} onChange={e => setField('forma_pagamento', e.target.value as WizardState['forma_pagamento'])} className={inputCls}>
                <option value="boleto">Boleto</option>
                <option value="pix">PIX</option>
                <option value="transferencia">Transferência</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="cheque">Cheque</option>
              </select>
            </div>
            <div className="sm:col-span-2 bg-violet-50/60 border border-violet-100 rounded-xl p-3">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={s.pagamento_antecipado}
                  onChange={e => setField('pagamento_antecipado', e.target.checked)}
                  className="mt-0.5"
                />
                <span className="text-xs text-gray-700">
                  <span className="font-semibold">Pagamento à vista</span> — o inquilino paga o período inteiro adiantado.
                  As parcelas são geradas <span className="font-medium">já quitadas</span>; o repasse ao proprietário continua mês a mês.
                </span>
              </label>
              {s.pagamento_antecipado && (
                <div className="mt-2">
                  <label className="text-xs font-medium text-gray-600 block mb-1">Data do pagamento à vista</label>
                  <input
                    type="date"
                    value={s.data_pagamento_antecipado}
                    onChange={e => setField('data_pagamento_antecipado', e.target.value)}
                    className={inputCls}
                  />
                  <p className="text-[10px] text-gray-400 mt-0.5">Se vazio, usa a data do primeiro aluguel.</p>
                </div>
              )}
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Índice reajuste</label>
              <select value={s.indice_reajuste} onChange={e => setField('indice_reajuste', e.target.value)} className={inputCls}>
                <option value="">—</option>
                <option value="IGPM">IGP-M</option>
                <option value="IPCA">IPCA</option>
                <option value="INPC">INPC</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-medium text-gray-600 block mb-1">Próximo reajuste</label>
              <input
                type="date"
                value={dataReajuste}
                onChange={e => setField('data_proximo_reajuste', e.target.value)}
                className={inputCls}
              />
              <p className="text-[10px] text-gray-400 mt-0.5">
                Calculado como 12 meses depois do início. É essa data que dispara o aviso no painel.
              </p>
            </div>
          </div>

          <div className="pt-3 border-t border-gray-50">
            <label className="text-xs font-medium text-gray-600 block mb-1">Observações</label>
            <textarea value={s.observacoes} onChange={e => setField('observacoes', e.target.value)} rows={2} className={`${inputCls} resize-y`} placeholder="Notas internas..." />
          </div>
        </section>
      )}

      {etapa === 5 && (
        <IntervenientesWizard valor={intervenientes} onChange={setIntervenientes} pessoas={pessoas} sugerida={comissaoIntermediacao} />
      )}

      {/* Etapa 6 — Revisão */}
      {etapa === 6 && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-5">
          <h2 className="text-base font-semibold text-gray-900 flex items-center gap-2">
            <FileSignature size={18} className="text-violet-600" />
            Revisão antes de salvar
          </h2>

          <div className="grid sm:grid-cols-2 gap-4 text-sm">
            <div className="bg-gray-50 rounded-xl p-3">
              <p className="text-xs text-gray-400 mb-1">Imóvel</p>
              <p className="font-semibold text-gray-900">{imovelSel?.titulo ?? '—'}</p>
            </div>
            <div className="bg-gray-50 rounded-xl p-3">
              <p className="text-xs text-gray-400 mb-1">Inquilino</p>
              <p className="font-semibold text-gray-900">{pessoas.find(p => p.id === s.inquilino_id)?.nome ?? '—'}</p>
            </div>
            <div className="bg-gray-50 rounded-xl p-3">
              <p className="text-xs text-gray-400 mb-1">Proprietário</p>
              <p className="font-semibold text-gray-900">{pessoas.find(p => p.id === s.proprietario_id)?.nome ?? '—'}</p>
            </div>
            <div className="bg-gray-50 rounded-xl p-3">
              <p className="text-xs text-gray-400 mb-1">Garantia</p>
              <p className="font-semibold text-gray-900 capitalize">
                {s.garantia_tipo === 'sem_garantia' ? 'Sem garantia' : s.garantia_tipo.replace('_', ' ')}
                {s.garantia_tipo === 'fiador' && ` · ${pessoas.find(p => p.id === s.fiador_id)?.nome ?? '—'}`}
                {s.garantia_tipo === 'caucao' && ` · ${fmtBRL(parseNumero(s.caucao_valor))}`}
              </p>
            </div>
            <div className="bg-gray-50 rounded-xl p-3">
              <p className="text-xs text-gray-400 mb-1">Atuação</p>
              <p className="font-semibold text-gray-900">
                {s.tipo_atuacao === 'administracao' && 'Administração imobiliária'}
                {s.tipo_atuacao === 'intermediacao' && `Intermediação${s.intermediador_assina ? ' (assina)' : ''}`}
                {s.tipo_atuacao === 'direto' && 'Locação direta'}
              </p>
            </div>
            <div className="bg-gray-50 rounded-xl p-3">
              <p className="text-xs text-gray-400 mb-1">Mobília</p>
              <p className="font-semibold text-gray-900">
                {s.tipo_mobilia === 'sem' && 'Sem mobília'}
                {s.tipo_mobilia === 'semi' && 'Semi-mobiliado'}
                {s.tipo_mobilia === 'parcial' && 'Parcialmente mobiliado'}
                {s.tipo_mobilia === 'total' && '100% mobiliado'}
              </p>
              {s.tipo_mobilia !== 'sem' && (
                <p className="text-[10px] text-violet-600 mt-0.5">Cadastre os bens em &ldquo;Inventário&rdquo; após criar</p>
              )}
            </div>
            <div className="bg-gray-50 rounded-xl p-3">
              <p className="text-xs text-gray-400 mb-1">Pet</p>
              <p className="font-semibold text-gray-900">
                {s.aceita_pet === 'nao' && 'Não aceita'}
                {s.aceita_pet === 'sim' && 'Aceita'}
                {s.aceita_pet === 'autorizacao' && 'Com autorização'}
                {s.aceita_pet === 'condominio' && 'Conforme condomínio'}
                {s.pet_observacao && ` · ${s.pet_observacao}`}
              </p>
            </div>
          </div>

          {intervenientes.lista.length > 0 && (
            <div className="bg-gray-50 rounded-xl p-3 text-sm">
              <p className="text-xs text-gray-400 mb-1">Intervenientes anuentes</p>
              <p className="font-semibold text-gray-900">{intervenientes.lista.map(i => i.nome).join(', ')}</p>
            </div>
          )}

          {/* Resumo financeiro */}
          <div className="bg-violet-50 border border-violet-100 rounded-2xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div>
              <p className="text-xs text-violet-700">Parcelas</p>
              <p className="text-xl font-bold text-violet-900">{previewParcelas.length}</p>
            </div>
            <div>
              <p className="text-xs text-violet-700">Total a receber</p>
              <p className="text-xl font-bold text-violet-900">{fmtBRL(resumo.total_a_receber)}</p>
            </div>
            <div>
              <p className="text-xs text-violet-700">Comissão total</p>
              <p className="text-xl font-bold text-violet-900">{fmtBRL(resumo.total_comissao)}</p>
            </div>
            <div>
              <p className="text-xs text-violet-700">Repasse total</p>
              <p className="text-xl font-bold text-violet-900">{fmtBRL(resumo.total_repasse)}</p>
            </div>
          </div>

          {/* Preview das parcelas */}
          {previewParcelas.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Parcelas que serão geradas</p>
              <div className="max-h-64 overflow-y-auto border border-gray-100 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 sticky top-0">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold text-gray-600">#</th>
                      <th className="text-left px-3 py-2 font-semibold text-gray-600">Vencimento</th>
                      <th className="text-right px-3 py-2 font-semibold text-gray-600">Boleto</th>
                      <th className="text-right px-3 py-2 font-semibold text-gray-600">Comissão</th>
                      <th className="text-right px-3 py-2 font-semibold text-gray-600">Repasse</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewParcelas.map(p => (
                      <tr key={p.numero} className="border-t border-gray-50">
                        <td className="px-3 py-1.5 text-gray-500">{p.numero}</td>
                        <td className="px-3 py-1.5 text-gray-700">{new Date(p.vencimento + 'T00:00:00').toLocaleDateString('pt-BR')}</td>
                        <td className="px-3 py-1.5 text-right font-medium text-gray-900">{fmtBRL(p.valor_total)}</td>
                        <td className="px-3 py-1.5 text-right text-violet-700">{fmtBRL(p.valor_comissao)}</td>
                        <td className="px-3 py-1.5 text-right text-green-700">{fmtBRL(p.valor_repasse_proprietario)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Erro */}
      {erro && (
        <div className="flex items-center gap-2 bg-red-50 text-red-700 text-sm rounded-xl px-4 py-3">
          <AlertCircle size={16} />
          <span>
            {erro}{' '}
            {contratoCriadoId && <Link href={`/painel/contratos/${contratoCriadoId}`} className="underline font-semibold">Abrir o contrato</Link>}
          </span>
        </div>
      )}

      {/* Navegação */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={voltar}
          disabled={etapa === 1 || isPending || (!!contratoCriadoId && etapa <= 5)}
          className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 hover:bg-gray-100 px-4 py-2.5 rounded-xl transition-colors disabled:opacity-30"
        >
          <ArrowLeft size={14} /> Voltar
        </button>

        {etapa < ETAPAS.length ? (
          <button
            type="button"
            onClick={avancar}
            className="flex items-center gap-2 bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold px-5 py-2.5 rounded-xl transition-colors"
          >
            Avançar <ArrowRight size={14} />
          </button>
        ) : (
          <button
            type="button"
            onClick={salvar}
            disabled={isPending}
            className="flex items-center gap-2 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white text-sm font-semibold px-5 py-2.5 rounded-xl transition-colors"
          >
            {isPending ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
            {contratoCriadoId ? 'Salvar intervenientes' : 'Criar contrato + gerar parcelas'}
          </button>
        )}
      </div>
    </div>
  )
}
