'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { exigirAcessoCRM } from '@/lib/crm/acesso'

export type TipoPessoa = 'proprietario' | 'inquilino' | 'fiador' | 'testemunha' | 'outro'

export type TipoPix = 'cpf' | 'cnpj' | 'email' | 'telefone' | 'aleatoria'

export interface PessoaInput {
  tipo: TipoPessoa
  nome: string
  cpf_cnpj?: string | null
  rg?: string | null
  rg_orgao_emissor?: string | null
  rg_uf?: string | null
  data_nascimento?: string | null
  naturalidade?: string | null
  estado_civil?: string | null
  genero?: string | null
  regime_bens?: string | null
  profissao?: string | null
  renda_mensal?: number | null
  nacionalidade?: string | null
  nome_pai?: string | null
  nome_mae?: string | null
  // Cônjuge (quando estado_civil = casado/união estável)
  conjuge_nome?: string | null
  conjuge_genero?: string | null
  conjuge_cpf?: string | null
  conjuge_rg?: string | null
  conjuge_rg_orgao?: string | null
  conjuge_data_nascimento?: string | null
  conjuge_profissao?: string | null
  conjuge_nacionalidade?: string | null
  conjuge_naturalidade?: string | null
  conjuge_nome_pai?: string | null
  conjuge_nome_mae?: string | null
  conjuge_endereco_logradouro?: string | null
  conjuge_endereco_numero?: string | null
  conjuge_endereco_bairro?: string | null
  conjuge_endereco_cidade?: string | null
  conjuge_endereco_estado?: string | null
  conjuge_endereco_cep?: string | null
  // Pessoa jurídica (preenchido quando cpf_cnpj tem 14 dígitos)
  nome_fantasia?: string | null
  inscricao_estadual?: string | null
  inscricao_municipal?: string | null
  // Corretor ou imobiliária: reaproveitado no interveniente anuente (v110)
  creci?: string | null
  creci_uf?: string | null
  email?: string | null
  telefone?: string | null
  whatsapp?: string | null
  endereco_cep?: string | null
  endereco_logradouro?: string | null
  endereco_numero?: string | null
  endereco_complemento?: string | null
  endereco_bairro?: string | null
  endereco_cidade?: string | null
  endereco_estado?: string | null
  // Recebimento
  pix_tipo?: TipoPix | null
  pix_chave?: string | null
  banco_nome?: string | null
  banco_codigo?: string | null
  banco_agencia?: string | null
  banco_conta?: string | null
  banco_tipo_conta?: 'corrente' | 'poupanca' | null
  banco_titular?: string | null
  observacoes?: string | null
}

function valida(input: PessoaInput): string | null {
  if (!input.nome?.trim() || input.nome.trim().length < 2) return 'Informe o nome.'
  if (!['proprietario','inquilino','fiador','testemunha','outro'].includes(input.tipo)) return 'Tipo inválido.'
  return null
}

function limpar(input: PessoaInput): PessoaInput {
  const clean = { ...input } as Record<string, unknown>
  for (const k of Object.keys(clean)) {
    const v = clean[k]
    if (typeof v === 'string') {
      const t = v.trim()
      clean[k] = t === '' ? null : t
    }
  }
  clean.nome = (input.nome ?? '').trim()
  clean.tipo = input.tipo
  return clean as unknown as PessoaInput
}

/**
 * Verifica se o CPF/CNPJ ou WhatsApp já existe em OUTRA pessoa do mesmo user.
 * Retorna o nome da pessoa duplicada se houver, senão null.
 */
async function checarDuplicidade(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  cpfCnpj: string | null | undefined,
  whatsapp: string | null | undefined,
  excluirId?: string,
): Promise<{ campo: 'cpf' | 'whatsapp'; nome: string } | null> {
  const cpfLimpo = cpfCnpj?.replace(/\D/g, '') || null
  const wppLimpo = whatsapp?.replace(/\D/g, '') || null
  if (!cpfLimpo && !wppLimpo) return null

  if (cpfLimpo) {
    let q = supabase
      .from('pessoas')
      .select('id, nome')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .eq('cpf_cnpj', cpfLimpo)
    if (excluirId) q = q.neq('id', excluirId)
    const { data } = await q.limit(1).maybeSingle()
    if (data) return { campo: 'cpf', nome: data.nome }
  }

  if (wppLimpo) {
    let q = supabase
      .from('pessoas')
      .select('id, nome')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .eq('whatsapp', wppLimpo)
    if (excluirId) q = q.neq('id', excluirId)
    const { data } = await q.limit(1).maybeSingle()
    if (data) return { campo: 'whatsapp', nome: data.nome }
  }

  return null
}

export async function criarPessoa(input: PessoaInput) {
  const erro = valida(input)
  if (erro) return { error: erro }

  const acesso = await exigirAcessoCRM()
  const supabase = await createClient()

  // Bloqueia duplicidade de CPF/CNPJ ou WhatsApp
  const dup = await checarDuplicidade(supabase, acesso.userId, input.cpf_cnpj, input.whatsapp)
  if (dup) {
    const campoLabel = dup.campo === 'cpf' ? 'CPF/CNPJ' : 'WhatsApp'
    return { error: `${campoLabel} já cadastrado em "${dup.nome}". Edite a pessoa existente em vez de criar uma nova.` }
  }

  const { data, error } = await supabase
    .from('pessoas')
    .insert({ ...limpar(input), user_id: acesso.userId })
    .select('id')
    .single()

  if (error) return { error: error.message }
  revalidatePath('/painel/clientes')
  return { ok: true, id: data.id as string }
}

export async function atualizarPessoa(id: string, input: PessoaInput) {
  const erro = valida(input)
  if (erro) return { error: erro }

  const acesso = await exigirAcessoCRM()
  const supabase = await createClient()

  // Bloqueia trocar CPF/WhatsApp pra um já usado por outra pessoa
  const dup = await checarDuplicidade(supabase, acesso.userId, input.cpf_cnpj, input.whatsapp, id)
  if (dup) {
    const campoLabel = dup.campo === 'cpf' ? 'CPF/CNPJ' : 'WhatsApp'
    return { error: `${campoLabel} já cadastrado em "${dup.nome}". Use outra pessoa ou ajuste o dado lá.` }
  }

  const { data: antes } = await supabase
    .from('pessoas').select('email, telefone, whatsapp').eq('id', id).maybeSingle()

  const limpo = limpar(input)
  const { error } = await supabase
    .from('pessoas')
    .update({ ...limpo, updated_at: new Date().toISOString() })
    .eq('id', id)

  if (error) return { error: error.message }
  if (antes) await levarContatoAosIntervenientes(acesso.userId, id, antes, limpo)
  revalidatePath('/painel/clientes')
  revalidatePath(`/painel/clientes/${id}`)
  return { ok: true }
}

const soDigitos = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '')
const emailNormal = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()

/**
 * O interveniente guarda uma cópia do contato de quando entrou no contrato.
 * E-mail e telefone não fazem parte do texto do documento (só servem para o
 * convite de assinatura e o contato), então acompanham o cadastro. Só segue
 * quem estava vazio ou ainda igual ao cadastro antigo; um contato escrito à
 * mão no contrato fica como está.
 */
async function levarContatoAosIntervenientes(
  userId: string,
  pessoaId: string,
  antes: { email: string | null; telefone: string | null; whatsapp: string | null },
  depois: PessoaInput,
) {
  const emailNovo = emailNormal(depois.email)
  const telNovo = soDigitos(depois.whatsapp || depois.telefone)
  const emailAntigo = emailNormal(antes.email)
  const telAntigo = soDigitos(antes.whatsapp || antes.telefone)
  // Sem retorno antecipado quando nada mudou: salvar o cadastro de novo
  // também completa o interveniente que entrou antes de ter e-mail.
  if (!emailNovo && !telNovo) return

  const admin = createAdminClient()
  const { data: linhas } = await admin
    .from('contrato_intervenientes').select('id, email, telefone')
    .eq('user_id', userId).eq('pessoa_id', pessoaId).is('removido_em', null)
  for (const l of linhas ?? []) {
    const patch: { email?: string; telefone?: string } = {}
    const emailAtual = emailNormal(l.email)
    if (emailNovo && emailNovo !== emailAtual && (!emailAtual || emailAtual === emailAntigo)) patch.email = emailNovo.slice(0, 200)
    const telAtual = soDigitos(l.telefone)
    if (telNovo && telNovo !== telAtual && (!telAtual || telAtual === telAntigo)) patch.telefone = telNovo
    if (Object.keys(patch).length) await admin.from('contrato_intervenientes').update(patch).eq('id', l.id).eq('user_id', userId)
  }
}

export async function excluirPessoa(id: string) {
  const acesso = await exigirAcessoCRM()
  const supabase = await createClient()
  // Soft delete: marca deleted_at; pode ser restaurado em /painel/lixeira
  const { error } = await supabase
    .from('pessoas')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', acesso.userId)
    .is('deleted_at', null)
  if (error) return { error: error.message }
  revalidatePath('/painel/clientes')
  revalidatePath('/painel/lixeira')
  redirect('/painel/clientes')
}

export async function restaurarPessoa(id: string) {
  const acesso = await exigirAcessoCRM()
  const supabase = await createClient()
  const { error } = await supabase
    .from('pessoas')
    .update({ deleted_at: null })
    .eq('id', id)
    .eq('user_id', acesso.userId)
  if (error) return { error: error.message }
  revalidatePath('/painel/clientes')
  revalidatePath('/painel/lixeira')
  return { ok: true }
}

export async function excluirDefinitivoPessoa(id: string) {
  const acesso = await exigirAcessoCRM()
  const supabase = await createClient()
  // Hard delete — só permite se já estava soft-deleted
  const { error } = await supabase
    .from('pessoas')
    .delete()
    .eq('id', id)
    .eq('user_id', acesso.userId)
    .not('deleted_at', 'is', null)
  if (error) return { error: error.message }
  revalidatePath('/painel/lixeira')
  return { ok: true }
}
