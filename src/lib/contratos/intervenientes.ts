/**
 * Intervenientes anuentes: tipos, validação, partilha da comissão e situação
 * do repasse. Sem banco e sem React: serve à tela, às actions, ao PDF e aos
 * testes, para que a conta mostrada seja a mesma que é gravada e impressa.
 *
 * Dinheiro é calculado em centavos inteiros e percentual em centésimos.
 * Ver docs/contratos-participantes.md.
 */
import type { ItemChecklist } from './checklist'

export type TipoPessoaInterveniente = 'pf' | 'pj'
export type Participacao = 'corretor_parceiro' | 'imobiliaria_parceira' | 'representante_legal' | 'anuente' | 'outro'
export type TipoPixInterveniente = 'cpf' | 'cnpj' | 'telefone' | 'email' | 'aleatoria'

export const PARTICIPACOES: Array<{ valor: Participacao; label: string; so?: TipoPessoaInterveniente }> = [
  { valor: 'corretor_parceiro', label: 'Corretor parceiro' },
  { valor: 'imobiliaria_parceira', label: 'Imobiliária parceira', so: 'pj' },
  { valor: 'representante_legal', label: 'Representante legal' },
  { valor: 'anuente', label: 'Anuente' },
  { valor: 'outro', label: 'Outro' },
]

export const TIPOS_PIX: Array<{ valor: TipoPixInterveniente; label: string }> = [
  { valor: 'cpf', label: 'CPF' },
  { valor: 'cnpj', label: 'CNPJ' },
  { valor: 'telefone', label: 'Telefone' },
  { valor: 'email', label: 'E-mail' },
  { valor: 'aleatoria', label: 'Chave aleatória' },
]

export const UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA',
  'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
]

/** O que o formulário envia. Textos livres chegam crus; `normalizarInterveniente` limpa. */
export interface IntervenienteInput {
  id?: string | null
  pessoa_id?: string | null
  /** Cria (ou reaproveita, pelo CPF/CNPJ) a pessoa em Clientes. */
  salvar_no_cadastro?: boolean
  tipo_pessoa: TipoPessoaInterveniente
  nome: string
  nome_fantasia?: string | null
  cpf_cnpj: string
  rg?: string | null
  creci?: string | null
  creci_uf?: string | null
  representante_nome?: string | null
  representante_cpf?: string | null
  telefone?: string | null
  email?: string | null
  participacao: Participacao
  participacao_descricao?: string | null
  observacoes_internas?: string | null
  assinatura_obrigatoria: boolean
  participa_comissao: boolean
  comissao_percentual: number
  pix_tipo?: TipoPixInterveniente | null
  pix_chave?: string | null
  beneficiario_nome?: string | null
  beneficiario_documento?: string | null
  /** Autorização expressa para pagar a outra pessoa. */
  beneficiario_autorizado?: boolean
  prazo_repasse_dias_uteis?: number | null
  observacoes_repasse?: string | null
}

/** Dados que saem no documento. É o que vai para o snapshot. */
export interface IntervenienteDoc {
  id: string
  tipo_pessoa: TipoPessoaInterveniente
  nome: string
  nome_fantasia: string | null
  cpf_cnpj: string
  rg: string | null
  creci: string | null
  creci_uf: string | null
  representante_nome: string | null
  representante_cpf: string | null
  participacao: Participacao
  participacao_descricao: string | null
  participa_comissao: boolean
  comissao_percentual: number
  prazo_repasse_dias_uteis: number | null
  /** Só preenchidos quando o contrato mostra os dados Pix. */
  pix_tipo: TipoPixInterveniente | null
  pix_chave: string | null
  beneficiario_nome: string | null
  beneficiario_documento: string | null
}

export interface DocumentoIntervenientes {
  versao: 1
  comissao_total: number
  mostrar_pix: boolean
  itens: IntervenienteDoc[]
}

// ── Documentos ──────────────────────────────────────────────────────

export const soDigitos = (v: string | null | undefined): string => (v ?? '').replace(/\D/g, '')

export function cpfValido(v: string | null | undefined): boolean {
  const d = soDigitos(v)
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false
  const dv = (n: number) => {
    let s = 0
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i)
    const r = (s * 10) % 11
    return r === 10 ? 0 : r
  }
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10])
}

export function cnpjValido(v: string | null | undefined): boolean {
  const d = soDigitos(v)
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false
  const dv = (n: number) => {
    let s = 0
    let peso = n - 7
    for (let i = 0; i < n; i++) {
      s += Number(d[i]) * peso
      peso = peso === 2 ? 9 : peso - 1
    }
    const r = s % 11
    return r < 2 ? 0 : 11 - r
  }
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13])
}

export const emailValido = (v: string | null | undefined): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((v ?? '').trim())

export const telefoneValido = (v: string | null | undefined): boolean => {
  const d = soDigitos(v)
  return d.length === 10 || d.length === 11
}

export function formatarDocumento(v: string | null | undefined): string {
  const d = soDigitos(v)
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  return v ?? ''
}

export const formatarPercentual = (n: number): string =>
  `${n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}%`

/** "CRECI-MT nº 1234", "CRECI nº 1234" ou null. */
export function textoCreci(creci: string | null | undefined, uf: string | null | undefined): string | null {
  const n = creci?.trim()
  if (!n) return null
  return `CRECI${uf?.trim() ? `-${uf.trim().toUpperCase()}` : ''} nº ${n}`
}

// ── Rótulos ─────────────────────────────────────────────────────────

interface ComParticipacao {
  participacao: Participacao
  participacao_descricao?: string | null
  tipo_pessoa?: TipoPessoaInterveniente
}

export function rotuloParticipacao(i: ComParticipacao): string {
  if (i.participacao === 'outro') return i.participacao_descricao?.trim() || 'Outro'
  if (i.participacao === 'corretor_parceiro' && i.tipo_pessoa === 'pj') return 'Corretora parceira'
  return PARTICIPACOES.find(p => p.valor === i.participacao)?.label ?? 'Anuente'
}

/** Papel no link de assinatura e no bloco do PDF. */
export function papelAssinatura(i: ComParticipacao): string {
  return i.participacao === 'anuente' ? 'Interveniente anuente' : `Interveniente anuente — ${rotuloParticipacao(i)}`
}

/** Quem põe a assinatura: pela empresa, o representante legal. */
export function nomeDeQuemAssina(i: {
  tipo_pessoa: TipoPessoaInterveniente; nome: string; representante_nome?: string | null
}): string {
  return i.tipo_pessoa === 'pj' && i.representante_nome ? i.representante_nome : i.nome
}

// ── Normalização e validação ────────────────────────────────────────

/** Tira o que viraria marcação ou placeholder dentro da cláusula. */
const limparTexto = (v: string | null | undefined, max: number): string | null =>
  (v ?? '').replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) || null

const limparNota = (v: string | null | undefined, max: number): string | null => (v ?? '').trim().slice(0, max) || null

/**
 * Aceita o CRECI do jeito que a pessoa escreve: "12130-F/MT", "CRECI-MT 12130",
 * "MT 12130". A UF que vier junto do número vale quando o campo está vazio.
 */
export function lerCreci(creci: string | null | undefined, uf?: string | null): { creci: string | null; creci_uf: string | null } {
  let n = (limparTexto(creci, 60) ?? '').replace(/^creci\b[\s\-/:.]*/i, '')
  let achada: string | null = null
  const fim = /^(.*\d.*?)[\s\-/]+([a-z]{2})$/i.exec(n)
  const inicio = /^([a-z]{2})[\s\-/:.]+(.*\d.*)$/i.exec(n)
  if (fim && UFS.includes(fim[2].toUpperCase())) { n = fim[1]; achada = fim[2].toUpperCase() }
  else if (inicio && UFS.includes(inicio[1].toUpperCase())) { n = inicio[2]; achada = inicio[1].toUpperCase() }
  n = n.replace(/^n[º°o.]+\s*/i, '').trim().slice(0, 30)
  if (!n) return { creci: null, creci_uf: null }
  return { creci: n, creci_uf: limparTexto(uf, 2)?.toUpperCase() ?? achada }
}

export function normalizarInterveniente(i: IntervenienteInput): IntervenienteInput {
  const pj = i.tipo_pessoa === 'pj'
  const com = !!i.participa_comissao
  const pixTipo = com ? (i.pix_tipo || null) : null
  const chaveCrua = (i.pix_chave ?? '').trim()
  const chave = !pixTipo || !chaveCrua ? null
    : pixTipo === 'cpf' || pixTipo === 'cnpj' ? soDigitos(chaveCrua)
    : pixTipo === 'telefone' ? soDigitos(chaveCrua).replace(/^55(?=\d{10,11}$)/, '')
    : chaveCrua.toLowerCase().slice(0, 140)
  return {
    id: i.id || null,
    pessoa_id: i.pessoa_id || null,
    salvar_no_cadastro: !!i.salvar_no_cadastro,
    tipo_pessoa: pj ? 'pj' : 'pf',
    nome: limparTexto(i.nome, 200) ?? '',
    nome_fantasia: pj ? limparTexto(i.nome_fantasia, 200) : null,
    cpf_cnpj: soDigitos(i.cpf_cnpj),
    rg: pj ? null : limparTexto(i.rg, 40),
    ...lerCreci(i.creci, i.creci_uf),
    representante_nome: pj ? limparTexto(i.representante_nome, 200) : null,
    representante_cpf: pj ? soDigitos(i.representante_cpf) || null : null,
    telefone: soDigitos(i.telefone) || null,
    email: (i.email ?? '').trim().toLowerCase().slice(0, 200) || null,
    participacao: i.participacao,
    participacao_descricao: i.participacao === 'outro' ? limparTexto(i.participacao_descricao, 80) : null,
    observacoes_internas: limparNota(i.observacoes_internas, 1000),
    assinatura_obrigatoria: i.assinatura_obrigatoria !== false,
    participa_comissao: com,
    comissao_percentual: com ? Math.round((Number(i.comissao_percentual) || 0) * 100) / 100 : 0,
    pix_tipo: pixTipo,
    pix_chave: chave,
    beneficiario_nome: com ? limparTexto(i.beneficiario_nome, 200) : null,
    beneficiario_documento: com ? soDigitos(i.beneficiario_documento) || null : null,
    beneficiario_autorizado: com && !!i.beneficiario_autorizado,
    prazo_repasse_dias_uteis: com && i.prazo_repasse_dias_uteis != null ? Math.round(Number(i.prazo_repasse_dias_uteis)) : null,
    observacoes_repasse: com ? limparNota(i.observacoes_repasse, 1000) : null,
  }
}

/** O Pix vai para alguém que não é o próprio interveniente. */
export function beneficiarioEhTerceiro(i: Pick<IntervenienteInput, 'cpf_cnpj' | 'beneficiario_documento'>): boolean {
  const b = soDigitos(i.beneficiario_documento)
  return !!b && b !== soDigitos(i.cpf_cnpj)
}

const CHAVE_ALEATORIA = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/

function erroDoPix(i: IntervenienteInput): string | null {
  if (!i.pix_tipo) return null
  const k = i.pix_chave
  if (!k) return 'Informe a chave Pix.'
  if (i.pix_tipo === 'cpf' && !cpfValido(k)) return 'Chave Pix: CPF inválido.'
  if (i.pix_tipo === 'cnpj' && !cnpjValido(k)) return 'Chave Pix: CNPJ inválido.'
  if (i.pix_tipo === 'telefone' && !telefoneValido(k)) return 'Chave Pix: telefone inválido.'
  if (i.pix_tipo === 'email' && !emailValido(k)) return 'Chave Pix: e-mail inválido.'
  if (i.pix_tipo === 'aleatoria' && !CHAVE_ALEATORIA.test(k)) return 'Chave Pix aleatória inválida.'
  if (!i.beneficiario_documento) return 'Informe o nome e o CPF/CNPJ de quem recebe o Pix.'
  // Chave de documento pertence ao dono do documento.
  if ((i.pix_tipo === 'cpf' || i.pix_tipo === 'cnpj') && k !== i.beneficiario_documento) {
    return 'A chave Pix é de um documento diferente do beneficiário informado.'
  }
  return null
}

/** Recebe o resultado de `normalizarInterveniente`. Devolve a 1ª mensagem de erro ou null. */
export function validarInterveniente(i: IntervenienteInput): string | null {
  const pj = i.tipo_pessoa === 'pj'
  if (i.nome.length < 2) return pj ? 'Informe a razão social.' : 'Informe o nome completo.'
  if (pj ? !cnpjValido(i.cpf_cnpj) : !cpfValido(i.cpf_cnpj)) return pj ? 'CNPJ inválido.' : 'CPF inválido.'
  if (pj) {
    if (!i.representante_nome) return 'Informe o representante legal da empresa.'
    if (!cpfValido(i.representante_cpf)) return 'CPF do representante legal inválido.'
  }
  if (i.creci_uf && !UFS.includes(i.creci_uf)) return 'UF do CRECI inválida.'
  if (i.telefone && !telefoneValido(i.telefone)) return 'Telefone inválido. Informe com DDD.'
  if (i.email && !emailValido(i.email)) return 'E-mail inválido.'
  const part = PARTICIPACOES.find(p => p.valor === i.participacao)
  if (!part) return 'Escolha o tipo de participação.'
  if (part.so && part.so !== i.tipo_pessoa) return 'Imobiliária parceira precisa ser pessoa jurídica.'
  if (i.participacao === 'outro' && !i.participacao_descricao) return 'Descreva o tipo de participação.'

  if (!i.participa_comissao) return null
  const p = i.comissao_percentual
  if (!Number.isFinite(p) || p <= 0) return 'Informe o percentual da comissão, maior que zero.'
  if (p > 100) return 'O percentual não pode passar de 100%.'
  const prazo = i.prazo_repasse_dias_uteis
  if (prazo == null || !Number.isFinite(prazo)) return 'Informe o prazo de repasse em dias úteis.'
  if (prazo < 0 || prazo > 90) return 'O prazo de repasse deve ficar entre 0 e 90 dias úteis.'

  const bd = i.beneficiario_documento
  if (bd && !cpfValido(bd) && !cnpjValido(bd)) return 'CPF/CNPJ do beneficiário inválido.'
  if (bd && !i.beneficiario_nome) return 'Informe o nome do beneficiário.'
  if (i.beneficiario_nome && !bd) return 'Informe o CPF/CNPJ do beneficiário.'
  const erroPix = erroDoPix(i)
  if (erroPix) return erroPix
  if (beneficiarioEhTerceiro(i) && !i.beneficiario_autorizado) {
    return 'O Pix vai para outra pessoa. Marque que o interveniente autorizou expressamente esse recebimento.'
  }
  return null
}

// ── Reaproveitamento do cadastro ────────────────────────────────────

/** Colunas de `pessoas` que o formulário aproveita. */
export interface PessoaCadastro {
  id: string
  nome: string
  cpf_cnpj: string | null
  rg: string | null
  nome_fantasia: string | null
  email: string | null
  telefone: string | null
  whatsapp: string | null
  creci: string | null
  creci_uf: string | null
  pix_tipo: string | null
  pix_chave: string | null
}

type UltimoUso = Partial<Pick<IntervenienteInput,
  'nome_fantasia' | 'rg' | 'creci' | 'creci_uf' | 'representante_nome' | 'representante_cpf' | 'telefone' | 'email' | 'participacao'
  | 'participacao_descricao' | 'pix_tipo' | 'pix_chave' | 'beneficiario_nome' | 'beneficiario_documento' | 'prazo_repasse_dias_uteis'>>

/**
 * Junta o cadastro com o último contrato em que a pessoa foi interveniente.
 * O cadastro manda; o último uso completa o que ele não tem. Percentual e
 * autorização para pagar a terceiro são de cada contrato e não são copiados.
 */
export function dadosDoCadastro(p: PessoaCadastro, ultimo: UltimoUso | null): Partial<IntervenienteInput> {
  const doc = soDigitos(p.cpf_cnpj)
  const pj = doc.length === 14
  const creci = p.creci ? lerCreci(p.creci, p.creci_uf) : lerCreci(ultimo?.creci, ultimo?.creci_uf)
  const pix = ultimo?.pix_chave
    ? {
        pix_tipo: ultimo.pix_tipo, pix_chave: ultimo.pix_chave,
        beneficiario_nome: ultimo.beneficiario_nome, beneficiario_documento: ultimo.beneficiario_documento,
      }
    : pixDoCadastro(p, doc)
  return {
    pessoa_id: p.id, tipo_pessoa: pj ? 'pj' : 'pf', nome: p.nome, cpf_cnpj: doc,
    rg: p.rg || ultimo?.rg, nome_fantasia: p.nome_fantasia || ultimo?.nome_fantasia,
    email: p.email || ultimo?.email, telefone: p.whatsapp || p.telefone || ultimo?.telefone,
    ...creci,
    representante_nome: ultimo?.representante_nome, representante_cpf: ultimo?.representante_cpf,
    participacao: ultimo?.participacao ?? (pj ? 'imobiliaria_parceira' : 'corretor_parceiro'),
    participacao_descricao: ultimo?.participacao_descricao,
    prazo_repasse_dias_uteis: ultimo?.prazo_repasse_dias_uteis,
    ...pix,
  }
}

/** Só aproveita a chave válida e da própria pessoa; a duvidosa fica em branco. */
function pixDoCadastro(p: PessoaCadastro, doc: string): Partial<IntervenienteInput> {
  if (!p.pix_chave || !TIPOS_PIX.some(t => t.valor === p.pix_tipo) || !doc) return {}
  const i = normalizarInterveniente({
    tipo_pessoa: 'pf', nome: p.nome, cpf_cnpj: doc, participacao: 'anuente', assinatura_obrigatoria: true,
    participa_comissao: true, comissao_percentual: 1, prazo_repasse_dias_uteis: 0,
    pix_tipo: p.pix_tipo as TipoPixInterveniente, pix_chave: p.pix_chave, beneficiario_nome: p.nome, beneficiario_documento: doc,
  })
  if (erroDoPix(i)) return {}
  return { pix_tipo: i.pix_tipo, pix_chave: i.pix_chave, beneficiario_nome: i.beneficiario_nome, beneficiario_documento: doc }
}

// ── Partilha ────────────────────────────────────────────────────────

export const emCentavos = (v: number): number => Math.round((Number(v) || 0) * 100)
export const emReais = (c: number): number => c / 100

/**
 * Comissão de intermediação quando o contrato não traz um valor próprio:
 * só sobre o aluguel. Seguro, IPTU, condomínio, multa e juros nunca entram.
 */
export function comissaoSugerida(c: {
  valor_aluguel: number
  taxa_admin_tipo: string | null
  taxa_admin_valor: number | null
  primeira_parcela_cheia: boolean | null
}): number {
  const aluguel = Number(c.valor_aluguel) || 0
  if (c.primeira_parcela_cheia) return aluguel
  const taxa = Number(c.taxa_admin_valor) || 0
  return c.taxa_admin_tipo === 'fixo' ? taxa : Math.round(aluguel * taxa) / 100
}

export interface Cota { id: string; percentual: number; centavos: number }
export interface Partilha {
  totalCentavos: number
  cotas: Cota[]
  administradora: { percentual: number; centavos: number }
  somaPercentual: number
  erro: string | null
}

/**
 * Divide o total entre os parceiros; a administradora fica com o restante.
 * Centavos que sobram do arredondamento vão para as maiores frações (em
 * empate, para a administradora), então a soma é sempre igual ao total.
 */
export function partilhar(totalCentavos: number, participantes: Array<{ id: string; percentual: number }>): Partilha {
  const bps = participantes.map(p => Math.round((Number(p.percentual) || 0) * 100))
  const soma = bps.reduce((s, b) => s + b, 0)
  const erro = bps.some(b => b < 0) ? 'Percentual negativo não é permitido.'
    : soma > 10000 ? `A soma dos percentuais é ${formatarPercentual(soma / 100)}. O máximo é 100%.`
    : null
  if (erro) {
    return {
      totalCentavos, somaPercentual: soma / 100, erro,
      cotas: participantes.map((p, i) => ({ id: p.id, percentual: bps[i] / 100, centavos: 0 })),
      administradora: { percentual: 0, centavos: 0 },
    }
  }
  const partes = [10000 - soma, ...bps].map((bp, i) => ({
    i, centavos: Math.floor(totalCentavos * bp / 10000), resto: (totalCentavos * bp) % 10000,
  }))
  let falta = totalCentavos - partes.reduce((s, p) => s + p.centavos, 0)
  for (const p of [...partes].sort((a, b) => b.resto - a.resto || a.i - b.i)) {
    if (falta <= 0) break
    p.centavos++
    falta--
  }
  return {
    totalCentavos, somaPercentual: soma / 100, erro: null,
    cotas: participantes.map((p, i) => ({ id: p.id, percentual: bps[i] / 100, centavos: partes[i + 1].centavos })),
    administradora: { percentual: (10000 - soma) / 100, centavos: partes[0].centavos },
  }
}

// ── Repasse ─────────────────────────────────────────────────────────

export type SituacaoRepasse = 'aguardando' | 'disponivel' | 'parcial' | 'pago' | 'cancelado' | 'estornado'

export const SITUACAO_REPASSE: Record<SituacaoRepasse, { label: string; cls: string }> = {
  aguardando: { label: 'Aguardando recebimento do aluguel', cls: 'bg-gray-100 text-gray-600' },
  disponivel: { label: 'Disponível para repasse', cls: 'bg-blue-50 text-blue-700' },
  parcial: { label: 'Parcialmente pago', cls: 'bg-amber-50 text-amber-800' },
  pago: { label: 'Pago', cls: 'bg-emerald-50 text-emerald-700' },
  cancelado: { label: 'Cancelado', cls: 'bg-gray-100 text-gray-400' },
  estornado: { label: 'Estornado', cls: 'bg-rose-50 text-rose-700' },
}

export interface ParcelaBase {
  status_pagamento: string
  valor_total: number
  valor_pago: number | null
  juros_multa?: number | null
  desconto?: number | null
  data_pagamento: string | null
  acordo_id?: string | null
}

export interface MovimentoComissao {
  id: string
  tipo: 'recebimento_parcial' | 'repasse' | 'estorno'
  interveniente_id: string | null
  valor: number
  data: string
  estorna_id: string | null
}

/** Parcela que ainda pode receber dinheiro em partes. */
export const parcelaEmAberto = (status: string): boolean => ['pendente', 'atrasado', 'renegociado'].includes(status)

/**
 * Quanto do 1º aluguel entrou (0 a 1) e quando.
 *
 * Parcela paga manda: os recebimentos parciais anteriores já fazem parte
 * dela e não somam de novo. Desconto concedido não reduz a comissão; acordo
 * de quitação reduz, como no resto do financeiro. Sem pagamento é zero,
 * mesmo que vencida.
 */
export function recebimentoPrimeiroAluguel(
  parcela: ParcelaBase | null, movimentos: MovimentoComissao[],
): { fracao: number; data: string | null; parcialCentavos: number } {
  const estornados = new Set(movimentos.filter(m => m.tipo === 'estorno').map(m => m.estorna_id))
  const parciais = movimentos.filter(m => m.tipo === 'recebimento_parcial' && !estornados.has(m.id))
  const parcialCentavos = parciais.reduce((s, m) => s + emCentavos(m.valor), 0)
  const total = parcela ? emCentavos(parcela.valor_total) : 0
  if (!parcela || total <= 0) return { fracao: 0, data: null, parcialCentavos }
  if (parcela.status_pagamento === 'pago') {
    const pago = parcela.valor_pago == null ? total : emCentavos(parcela.valor_pago)
    const devido = parcela.acordo_id ? total
      : total + emCentavos(parcela.juros_multa ?? 0) - emCentavos(parcela.desconto ?? 0)
    const fracao = devido <= 0 ? 1 : Math.min(1, Math.max(0, pago / devido))
    return { fracao, data: parcela.data_pagamento?.slice(0, 10) ?? null, parcialCentavos }
  }
  // Cancelada ou isenta não rende comissão.
  if (!parcelaEmAberto(parcela.status_pagamento)) return { fracao: 0, data: null, parcialCentavos }
  const datas = parciais.map(m => m.data.slice(0, 10)).sort()
  return { fracao: Math.min(1, parcialCentavos / total), data: datas[datas.length - 1] ?? null, parcialCentavos }
}

export interface RepasseCalculado {
  id: string
  percentual: number
  previstoCentavos: number
  /** Parte dele no que já entrou. */
  recebidoCentavos: number
  repassadoCentavos: number
  /** O que pode ser pago agora. */
  disponivelCentavos: number
  /** Previsto menos o já repassado. */
  saldoCentavos: number
  /** Repassado além do recebido (ex.: pagamento do aluguel desfeito depois). */
  excedenteCentavos: number
  situacao: SituacaoRepasse
  recebidoEm: string | null
  repassadoEm: string | null
}

export function calcularRepasses(args: {
  totalCentavos: number
  participantes: Array<{ id: string; percentual: number; cancelado?: boolean }>
  parcela: ParcelaBase | null
  movimentos: MovimentoComissao[]
}): {
  itens: RepasseCalculado[]
  recebidoTotalCentavos: number
  fracao: number
  recebidoEm: string | null
  partilha: Partilha
} {
  const partilha = partilhar(args.totalCentavos, args.participantes)
  const rec = recebimentoPrimeiroAluguel(args.parcela, args.movimentos)
  const recebidoTotalCentavos = Math.floor(args.totalCentavos * rec.fracao + 1e-6)
  const doRecebido = partilhar(recebidoTotalCentavos, args.participantes)
  const estornados = new Set(args.movimentos.filter(m => m.tipo === 'estorno').map(m => m.estorna_id))

  const itens = args.participantes.map((p, i): RepasseCalculado => {
    const previsto = partilha.cotas[i].centavos
    // O arredondamento do parcial nunca passa da cota final.
    const recebido = Math.min(previsto, doRecebido.cotas[i].centavos)
    const meus = args.movimentos.filter(m => m.interveniente_id === p.id && m.tipo === 'repasse')
    const validos = meus.filter(m => !estornados.has(m.id))
    const repassado = validos.reduce((s, m) => s + emCentavos(m.valor), 0)
    const disponivel = p.cancelado ? 0 : Math.max(0, recebido - repassado)
    const situacao: SituacaoRepasse = p.cancelado ? 'cancelado'
      : previsto > 0 && repassado >= previsto ? 'pago'
      : repassado > 0 ? 'parcial'
      : meus.length > 0 ? 'estornado'
      : disponivel > 0 ? 'disponivel'
      : 'aguardando'
    const datas = validos.map(m => m.data.slice(0, 10)).sort()
    return {
      id: p.id,
      percentual: partilha.cotas[i].percentual,
      previstoCentavos: previsto,
      recebidoCentavos: recebido,
      repassadoCentavos: repassado,
      disponivelCentavos: disponivel,
      saldoCentavos: p.cancelado ? 0 : Math.max(0, previsto - repassado),
      excedenteCentavos: Math.max(0, repassado - recebido),
      situacao,
      recebidoEm: recebido > 0 ? rec.data : null,
      repassadoEm: datas[datas.length - 1] ?? null,
    }
  })
  return { itens, recebidoTotalCentavos, fracao: rec.fracao, recebidoEm: rec.data, partilha }
}

// ── Assinatura ──────────────────────────────────────────────────────

export type StatusAssinatura =
  | 'nao_enviado' | 'aguardando' | 'enviado' | 'visualizado' | 'assinado' | 'recusado' | 'cancelado'

export const STATUS_ASSINATURA: Record<StatusAssinatura, { label: string; cls: string }> = {
  nao_enviado: { label: 'Não enviado', cls: 'bg-gray-100 text-gray-500' },
  aguardando: { label: 'Aguardando assinatura', cls: 'bg-amber-50 text-amber-700' },
  enviado: { label: 'Enviado', cls: 'bg-blue-50 text-blue-700' },
  visualizado: { label: 'Visualizado', cls: 'bg-violet-50 text-violet-700' },
  assinado: { label: 'Assinado', cls: 'bg-emerald-50 text-emerald-700' },
  recusado: { label: 'Recusado', cls: 'bg-rose-50 text-rose-700' },
  cancelado: { label: 'Cancelado', cls: 'bg-gray-100 text-gray-400' },
}

export function statusAssinatura(
  sig: { status: string; convite_enviado_em?: string | null; visualizado_em?: string | null } | null | undefined,
  processo: string | null | undefined,
): StatusAssinatura {
  if (!sig) return 'nao_enviado'
  if (sig.status === 'assinado') return 'assinado'
  if (processo === 'cancelado') return 'cancelado'
  if (sig.status === 'recusado') return 'recusado'
  if (sig.visualizado_em) return 'visualizado'
  if (sig.convite_enviado_em) return 'enviado'
  return 'aguardando'
}

/**
 * O processo fecha quando todos os obrigatórios assinaram. Facultativo
 * pendente ou que recusou não segura; obrigatório que recusou segura.
 */
export function processoPodeConcluir(sigs: Array<{ status: string; obrigatorio?: boolean | null }>): boolean {
  return sigs.some(s => s.status === 'assinado')
    && sigs.every(s => s.status === 'assinado' || s.obrigatorio === false)
}

// ── Checklist pré-PDF ───────────────────────────────────────────────

/** Contrato sem interveniente não ganha item nenhum, salvo texto órfão. */
export function verificarIntervenientes(
  doc: DocumentoIntervenientes | null,
  clausulas: Array<{ titulo: string; corpo: string; origem?: string | null }> = [],
): ItemChecklist[] {
  const itens: ItemChecklist[] = []
  const lista = doc?.itens ?? []
  const participantes = lista.filter(i => i.participa_comissao)

  for (const c of clausulas) {
    if (c.origem !== 'intervenientes' && c.origem !== 'parceria_intermediacao') continue
    const esperados = c.origem === 'intervenientes' ? lista : participantes
    if (esperados.length === 0) {
      itens.push({
        id: `interveniente_orfa_${c.origem}`,
        rotulo: `"${c.titulo}" sem interveniente`,
        severidade: 'warn',
        mensagem: 'O texto foi personalizado e não há mais interveniente para ele. Volte ao texto automático para a cláusula sair do contrato.',
      })
      continue
    }
    const texto = c.corpo.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').toLowerCase()
    const fora = esperados.filter(i => !texto.includes(i.nome.toLowerCase()))
    if (fora.length > 0) {
      itens.push({
        id: `interveniente_desatualizada_${c.origem}`,
        rotulo: `"${c.titulo}" não cita ${fora.map(f => f.nome).join(', ')}`,
        severidade: 'warn',
        mensagem: 'O texto foi personalizado antes da última mudança nos intervenientes. Atualize ou volte ao automático.',
      })
    }
  }
  if (!doc || participantes.length === 0) return itens

  const p = partilhar(emCentavos(doc.comissao_total), participantes.map(i => ({ id: i.id, percentual: i.comissao_percentual })))
  if (p.erro) {
    itens.push({ id: 'interveniente_partilha', rotulo: 'Partilha da comissão', severidade: 'block', mensagem: p.erro })
  } else if (p.totalCentavos <= 0) {
    itens.push({
      id: 'interveniente_comissao',
      rotulo: 'Valor da comissão de intermediação',
      severidade: 'block',
      mensagem: 'Há interveniente com participação na comissão, mas o valor total está zerado. Informe na página do contrato, em "Intervenientes anuentes".',
    })
  } else {
    itens.push({ id: 'interveniente_partilha', rotulo: 'Partilha da comissão confere', severidade: 'ok' })
  }
  if (doc.mostrar_pix) {
    for (const i of participantes.filter(x => !x.pix_chave)) {
      itens.push({
        id: `interveniente_pix_${i.id}`,
        rotulo: `${i.nome} sem chave Pix`,
        severidade: 'warn',
        mensagem: 'O contrato está marcado para mostrar os dados Pix, e este parceiro sai sem eles.',
      })
    }
  }
  return itens
}
