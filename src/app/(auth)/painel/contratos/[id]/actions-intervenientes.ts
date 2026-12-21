'use server'

/**
 * Intervenientes anuentes e repasse da comissão de intermediação (v110).
 *
 * As tabelas só aceitam escrita do service-role, então TODA action daqui
 * confere a posse do contrato antes de ler ou gravar. CPF/CNPJ e chave Pix
 * não vão para evento, log nem mensagem de erro.
 *
 * Nenhum dinheiro sai do sistema: registrar repasse é anotar uma
 * transferência que o operador já fez no banco dele.
 */
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { exigirAcessoCRM } from '@/lib/crm/acesso'
import { formatarBRL } from '@/lib/formatters'
import {
  beneficiarioEhTerceiro, dadosDoCadastro, emCentavos, emReais, formatarDocumento, formatarPercentual, normalizarInterveniente,
  parcelaEmAberto, partilhar, recebimentoPrimeiroAluguel, rotuloParticipacao, soDigitos, validarInterveniente,
  type IntervenienteInput,
} from '@/lib/contratos/intervenientes'
import { comContatoDoCadastro, documentoAtual, situacaoDocumento } from '@/lib/contratos/intervenientes-dados'
import { carregarRepasses } from '@/lib/contratos/intervenientes-repasses'

type Admin = ReturnType<typeof createAdminClient>
type Resultado = { error?: string; ok?: boolean }

const BUCKET = 'contratos-docs'
const MAX_FILE = 20 * 1024 * 1024
const MIMES_OK = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const MSG_TRAVADO = {
  assinado: 'Contrato já assinado. Os intervenientes e a partilha não mudam mais; use um termo aditivo.',
  enviado: 'Contrato em assinatura. Cancele o envio para mudar os intervenientes.',
} as const

// ── Apoio ───────────────────────────────────────────────────────────

async function contratoDoUsuario(admin: Admin, contratoId: string, userId: string) {
  if (!UUID.test(contratoId)) return null
  const { data } = await admin
    .from('contratos_locacao').select('id, codigo')
    .eq('id', contratoId).eq('user_id', userId).is('deleted_at', null).maybeSingle()
  return data
}

async function intervenienteDoUsuario(admin: Admin, id: string, userId: string) {
  if (!UUID.test(id)) return null
  const { data } = await admin
    .from('contrato_intervenientes').select('*')
    .eq('id', id).eq('user_id', userId).is('removido_em', null).maybeSingle()
  if (!data || !(await contratoDoUsuario(admin, data.contrato_id, userId))) return null
  return data
}

async function historico(admin: Admin, contratoId: string, userId: string, descricao: string, metadata: Record<string, unknown>) {
  await admin.from('eventos_contrato').insert({
    contrato_id: contratoId, user_id: userId, tipo: 'contrato_atualizado', descricao, metadata,
  })
}

/** Mensagem para a tela sem repassar o texto do banco, que pode citar o documento. */
function erroDoBanco(e: { code?: string }): string {
  if (e.code === '42P01' || e.code === 'PGRST205' || e.code === '42703' || e.code === 'PGRST204') return 'Falta rodar a migration v110.'
  if (e.code === '23505') return 'Este CPF/CNPJ já está entre os intervenientes deste contrato.'
  return 'Não consegui salvar. Confira os dados e tente de novo.'
}

function revalidar(contratoId: string) {
  revalidatePath(`/painel/contratos/${contratoId}`)
  revalidatePath(`/painel/contratos/${contratoId}/gerar`)
  revalidatePath('/painel/financeiro/comissoes')
}

/** Acha a pessoa pelo documento ou cria. No cadastro que já existe, só completa o CRECI em branco. */
async function vincularPessoa(admin: Admin, userId: string, i: IntervenienteInput): Promise<string | null> {
  if (i.pessoa_id) {
    const { data } = await admin.from('pessoas').select('id, creci, creci_uf, email, telefone, whatsapp')
      .eq('id', i.pessoa_id).eq('user_id', userId).maybeSingle()
    if (data) await completarCadastro(admin, userId, data, i)
    return data?.id ?? null
  }
  if (!i.salvar_no_cadastro) return null
  const { data: existente } = await admin.from('pessoas').select('id, creci, creci_uf, email, telefone, whatsapp')
    .eq('user_id', userId).is('deleted_at', null)
    .in('cpf_cnpj', [i.cpf_cnpj, formatarDocumento(i.cpf_cnpj)]).limit(1).maybeSingle()
  if (existente) { await completarCadastro(admin, userId, existente, i); return existente.id }
  const { data: nova } = await admin.from('pessoas').insert({
    user_id: userId, tipo: 'outro', nome: i.nome, cpf_cnpj: i.cpf_cnpj, rg: i.rg, nome_fantasia: i.nome_fantasia,
    email: i.email, telefone: i.telefone, whatsapp: i.telefone, creci: i.creci, creci_uf: i.creci_uf,
  }).select('id').single()
  return nova?.id ?? null
}

/** No cadastro que já existe, só preenche o que está em branco: CRECI, e-mail e telefone. */
async function completarCadastro(
  admin: Admin, userId: string,
  p: { id: string; creci: string | null; creci_uf: string | null; email: string | null; telefone: string | null; whatsapp: string | null },
  i: IntervenienteInput,
) {
  const patch: Record<string, string | null> = {}
  if (i.creci && !(p.creci && (p.creci !== i.creci || p.creci_uf || !i.creci_uf))) {
    patch.creci = i.creci; patch.creci_uf = i.creci_uf ?? null
  }
  if (i.email && !p.email) patch.email = i.email ?? null
  if (i.telefone && !p.telefone && !p.whatsapp) { patch.telefone = i.telefone ?? null; patch.whatsapp = i.telefone ?? null }
  if (Object.keys(patch).length) await admin.from('pessoas').update(patch).eq('id', p.id).eq('user_id', userId)
}

/** O que o interveniente deixou em branco vem do cadastro ligado a ele. */
async function comContato(admin: Admin, userId: string, i: IntervenienteInput, pessoaId: string | null): Promise<IntervenienteInput> {
  const [com] = await comContatoDoCadastro(admin, userId, [{ ...i, pessoa_id: pessoaId }])
  return { ...i, email: com.email, telefone: com.telefone }
}

function paraLinha(i: IntervenienteInput, pessoaId: string | null, userId: string, autorizadoAntes?: { em: string | null; por: string | null }) {
  const terceiro = i.participa_comissao && beneficiarioEhTerceiro(i)
  return {
    pessoa_id: pessoaId,
    tipo_pessoa: i.tipo_pessoa, nome: i.nome, nome_fantasia: i.nome_fantasia, cpf_cnpj: i.cpf_cnpj, rg: i.rg,
    creci: i.creci, creci_uf: i.creci_uf,
    representante_nome: i.representante_nome, representante_cpf: i.representante_cpf,
    telefone: i.telefone, email: i.email,
    participacao: i.participacao, participacao_descricao: i.participacao_descricao,
    observacoes_internas: i.observacoes_internas, assinatura_obrigatoria: i.assinatura_obrigatoria,
    participa_comissao: i.participa_comissao, comissao_percentual: i.comissao_percentual,
    ...dadosRepasse(i, terceiro, userId, autorizadoAntes),
  }
}

function dadosRepasse(i: IntervenienteInput, terceiro: boolean, userId: string, antes?: { em: string | null; por: string | null }) {
  return {
    pix_tipo: i.pix_tipo, pix_chave: i.pix_chave,
    beneficiario_nome: i.beneficiario_nome, beneficiario_documento: i.beneficiario_documento,
    beneficiario_autorizado_em: terceiro ? antes?.em ?? new Date().toISOString() : null,
    beneficiario_autorizado_por: terceiro ? antes?.por ?? userId : null,
    prazo_repasse_dias_uteis: i.prazo_repasse_dias_uteis,
    observacoes_repasse: i.observacoes_repasse,
  }
}

// ── Cadastro ────────────────────────────────────────────────────────

/** Dados de uma pessoa já cadastrada, completados pelo último contrato em que ela foi interveniente. */
export async function dadosPessoaParaInterveniente(pessoaId: string): Promise<{ error?: string; dados?: Partial<IntervenienteInput> }> {
  const acesso = await exigirAcessoCRM()
  if (!UUID.test(pessoaId)) return { error: 'Pessoa inválida.' }
  const admin = createAdminClient()
  const { data: p, error } = await admin.from('pessoas')
    .select('id, nome, cpf_cnpj, rg, nome_fantasia, email, telefone, whatsapp, creci, creci_uf, pix_tipo, pix_chave')
    .eq('id', pessoaId).eq('user_id', acesso.userId).is('deleted_at', null).maybeSingle()
  if (error) return { error: erroDoBanco(error) }
  if (!p) return { error: 'Pessoa não encontrada.' }
  const doc = soDigitos(p.cpf_cnpj)
  const { data: ultimo } = doc
    ? await admin.from('contrato_intervenientes')
        .select('nome_fantasia, rg, creci, creci_uf, representante_nome, representante_cpf, telefone, email, participacao, participacao_descricao, pix_tipo, pix_chave, beneficiario_nome, beneficiario_documento, prazo_repasse_dias_uteis')
        .eq('user_id', acesso.userId).eq('cpf_cnpj', doc)
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
    : { data: null }
  return { dados: dadosDoCadastro(p, ultimo) }
}

/** Cadastro completo, com Pix. Só é pedido ao abrir a edição. */
export async function carregarInterveniente(id: string): Promise<{ error?: string; dados?: IntervenienteInput }> {
  const acesso = await exigirAcessoCRM()
  const admin = createAdminClient()
  const achado = await intervenienteDoUsuario(admin, id, acesso.userId)
  if (!achado) return { error: 'Interveniente não encontrado.' }
  const [i] = await comContatoDoCadastro(admin, acesso.userId, [achado])
  return {
    dados: {
      id: i.id, pessoa_id: i.pessoa_id, tipo_pessoa: i.tipo_pessoa, nome: i.nome, nome_fantasia: i.nome_fantasia,
      cpf_cnpj: i.cpf_cnpj, rg: i.rg, creci: i.creci, creci_uf: i.creci_uf,
      representante_nome: i.representante_nome, representante_cpf: i.representante_cpf,
      telefone: i.telefone, email: i.email, participacao: i.participacao, participacao_descricao: i.participacao_descricao,
      observacoes_internas: i.observacoes_internas, assinatura_obrigatoria: i.assinatura_obrigatoria,
      participa_comissao: i.participa_comissao, comissao_percentual: Number(i.comissao_percentual) || 0,
      pix_tipo: i.pix_tipo, pix_chave: i.pix_chave, beneficiario_nome: i.beneficiario_nome,
      beneficiario_documento: i.beneficiario_documento, beneficiario_autorizado: !!i.beneficiario_autorizado_em,
      prazo_repasse_dias_uteis: i.prazo_repasse_dias_uteis, observacoes_repasse: i.observacoes_repasse,
    },
  }
}

export async function salvarInterveniente(contratoId: string, entrada: IntervenienteInput): Promise<Resultado> {
  const acesso = await exigirAcessoCRM()
  const admin = createAdminClient()
  if (!(await contratoDoUsuario(admin, contratoId, acesso.userId))) return { error: 'Contrato não encontrado.' }

  const i = normalizarInterveniente(entrada)
  const erro = validarInterveniente(i)
  if (erro) return { error: erro }

  const atual = i.id ? await intervenienteDoUsuario(admin, i.id, acesso.userId) : null
  if (i.id && (!atual || atual.contrato_id !== contratoId)) return { error: 'Interveniente não encontrado.' }

  const { trava } = await situacaoDocumento(admin, contratoId)
  if (trava) {
    // Documento fechado: só o que é interno. O texto que as partes leram
    // (inclusive o Pix, se saiu nele) está na foto e não muda.
    if (!atual) return { error: MSG_TRAVADO[trava] }
    const terceiro = atual.participa_comissao && beneficiarioEhTerceiro({ ...i, cpf_cnpj: atual.cpf_cnpj })
    const { error } = await admin.from('contrato_intervenientes').update({
      ...(atual.participa_comissao ? {
        ...dadosRepasse(i, terceiro, acesso.userId, autorizacaoAnterior(atual, i)),
        prazo_repasse_dias_uteis: atual.prazo_repasse_dias_uteis,
      } : {}),
      ...(await comContato(admin, acesso.userId, i, atual.pessoa_id).then(c => ({ telefone: c.telefone, email: c.email }))),
      observacoes_internas: i.observacoes_internas,
      updated_at: new Date().toISOString(),
    }).eq('id', atual.id)
    if (error) return { error: erroDoBanco(error) }
    await historico(admin, contratoId, acesso.userId,
      `Dados internos do interveniente ${atual.nome} atualizados${trocouPix(atual, i) ? ' (dados de recebimento alterados)' : ''}`,
      { interveniente_id: atual.id, documento: trava })
    revalidar(contratoId)
    return { ok: true }
  }

  // Soma com os outros: nunca passa de 100%.
  const { data: outros, error: errOutros } = await admin.from('contrato_intervenientes')
    .select('id, comissao_percentual, ordem').eq('contrato_id', contratoId).is('removido_em', null)
  if (errOutros) return { error: erroDoBanco(errOutros) }
  const demais = (outros ?? []).filter(o => o.id !== i.id)
  const p = partilhar(0, [...demais.map(o => ({ id: o.id, percentual: Number(o.comissao_percentual) })), { id: 'novo', percentual: i.comissao_percentual }])
  if (p.erro) return { error: p.erro }

  if (atual && atual.participa_comissao
      && (!i.participa_comissao || Number(atual.comissao_percentual) !== i.comissao_percentual)
      && (await temRepasseAtivo(admin, atual.id))) {
    return { error: 'Já há repasse registrado para este parceiro. Estorne antes de mudar a participação.' }
  }

  const pessoaId = await vincularPessoa(admin, acesso.userId, i)
  const linha = paraLinha(await comContato(admin, acesso.userId, i, pessoaId), pessoaId, acesso.userId, atual ? autorizacaoAnterior(atual, i) : undefined)
  const { data: gravado, error } = atual
    ? await admin.from('contrato_intervenientes').update({ ...linha, updated_at: new Date().toISOString() }).eq('id', atual.id).select('id').single()
    : await admin.from('contrato_intervenientes').insert({
        ...linha, user_id: acesso.userId, contrato_id: contratoId, ordem: Math.max(0, ...demais.map(o => o.ordem + 1)),
      }).select('id').single()
  if (error || !gravado) return { error: erroDoBanco(error ?? {}) }

  await historico(admin, contratoId, acesso.userId, atual
    ? `Interveniente anuente alterado: ${i.nome}${mudancaPercentual(Number(atual.comissao_percentual), i.comissao_percentual)}${trocouPix(atual, i) ? ' (dados de recebimento alterados)' : ''}`
    : `Interveniente anuente incluído: ${i.nome} (${rotuloParticipacao(i)})${i.participa_comissao ? `, ${formatarPercentual(i.comissao_percentual)} da comissão` : ''}`,
    { interveniente_id: gravado.id, participacao: i.participacao, percentual: i.comissao_percentual, beneficiario_terceiro: i.participa_comissao && beneficiarioEhTerceiro(i) })
  revalidar(contratoId)
  return { ok: true }
}

const mudancaPercentual = (antes: number, depois: number): string =>
  antes === depois ? '' : `, comissão ${formatarPercentual(antes)} → ${formatarPercentual(depois)}`

const trocouPix = (a: { pix_tipo: string | null; pix_chave: string | null; beneficiario_documento: string | null }, i: IntervenienteInput): boolean =>
  a.pix_tipo !== i.pix_tipo || a.pix_chave !== i.pix_chave || a.beneficiario_documento !== i.beneficiario_documento

/** A autorização vale para aquele beneficiário: trocou, é uma nova. */
function autorizacaoAnterior(
  a: { beneficiario_documento: string | null; beneficiario_autorizado_em: string | null; beneficiario_autorizado_por: string | null },
  i: IntervenienteInput,
) {
  return a.beneficiario_documento === i.beneficiario_documento
    ? { em: a.beneficiario_autorizado_em, por: a.beneficiario_autorizado_por } : undefined
}

async function temRepasseAtivo(admin: Admin, intervenienteId: string): Promise<boolean> {
  const { data } = await admin.from('contrato_comissao_movimentos')
    .select('id, tipo, estorna_id').eq('interveniente_id', intervenienteId)
  const estornados = new Set((data ?? []).map(m => m.estorna_id).filter(Boolean))
  return (data ?? []).some(m => m.tipo === 'repasse' && !estornados.has(m.id))
}

export async function removerInterveniente(id: string): Promise<Resultado> {
  const acesso = await exigirAcessoCRM()
  const admin = createAdminClient()
  const i = await intervenienteDoUsuario(admin, id, acesso.userId)
  if (!i) return { error: 'Interveniente não encontrado.' }
  const { trava } = await situacaoDocumento(admin, i.contrato_id)
  if (trava) return { error: MSG_TRAVADO[trava] }
  if (await temRepasseAtivo(admin, id)) return { error: 'Já há repasse registrado para este parceiro. Estorne antes de remover.' }
  const { error } = await admin.from('contrato_intervenientes')
    .update({ removido_em: new Date().toISOString() }).eq('id', id)
  if (error) return { error: erroDoBanco(error) }
  await historico(admin, i.contrato_id, acesso.userId, `Interveniente anuente removido: ${i.nome}`, { interveniente_id: id })
  revalidar(i.contrato_id)
  return { ok: true }
}

/** Grava os que foram preenchidos no cadastro do contrato, todos ou nenhum. */
export async function salvarIntervenientesDoNovoContrato(
  contratoId: string, entradas: IntervenienteInput[], comissaoTotal: number | null, mostrarPix: boolean,
): Promise<Resultado> {
  const acesso = await exigirAcessoCRM()
  const admin = createAdminClient()
  if (!(await contratoDoUsuario(admin, contratoId, acesso.userId))) return { error: 'Contrato não encontrado.' }
  if (entradas.length === 0) return { ok: true }
  if (entradas.length > 50) return { error: 'Intervenientes demais em um contrato só.' }

  const lista = entradas.map(e => normalizarInterveniente({ ...e, id: null }))
  for (const i of lista) {
    const erro = validarInterveniente(i)
    if (erro) return { error: `${i.nome || 'Interveniente'}: ${erro}` }
  }
  if (new Set(lista.map(i => i.cpf_cnpj)).size !== lista.length) return { error: 'O mesmo CPF/CNPJ aparece duas vezes entre os intervenientes.' }
  const p = partilhar(0, lista.map((i, k) => ({ id: String(k), percentual: i.comissao_percentual })))
  if (p.erro) return { error: p.erro }

  const linhas = []
  for (const [ordem, i] of lista.entries()) {
    const pessoaId = await vincularPessoa(admin, acesso.userId, i)
    linhas.push({ ...paraLinha(await comContato(admin, acesso.userId, i, pessoaId), pessoaId, acesso.userId), user_id: acesso.userId, contrato_id: contratoId, ordem })
  }
  const { error } = await admin.from('contrato_intervenientes').insert(linhas)
  if (error) return { error: erroDoBanco(error) }
  const { error: errC } = await admin.from('contratos_locacao').update({
    comissao_intermediacao_valor: comissaoTotal != null && comissaoTotal > 0 ? comissaoTotal : null,
    parceria_mostrar_pix: mostrarPix,
  }).eq('id', contratoId).eq('user_id', acesso.userId)
  if (errC) return { error: erroDoBanco(errC) }
  await historico(admin, contratoId, acesso.userId,
    `Intervenientes anuentes incluídos: ${lista.map(i => i.nome).join(', ')}`,
    { quantidade: lista.length, percentuais: lista.map(i => i.comissao_percentual) })
  revalidar(contratoId)
  return { ok: true }
}

/** Valor total da comissão (null = calculado) e se o Pix sai no contrato. */
export async function salvarParceria(
  contratoId: string, input: { comissao_total: number | null; mostrar_pix: boolean },
): Promise<Resultado> {
  const acesso = await exigirAcessoCRM()
  const admin = createAdminClient()
  if (!(await contratoDoUsuario(admin, contratoId, acesso.userId))) return { error: 'Contrato não encontrado.' }
  const { trava } = await situacaoDocumento(admin, contratoId)
  if (trava) return { error: MSG_TRAVADO[trava] }
  const total = input.comissao_total == null ? null : emReais(emCentavos(input.comissao_total))
  if (total != null && (total < 0 || total > 9_999_999)) return { error: 'Valor da comissão inválido.' }

  const { data: c } = await admin.from('contratos_locacao').select('comissao_intermediacao_valor').eq('id', contratoId).single()
  const definida = c?.comissao_intermediacao_valor == null ? null : Number(c.comissao_intermediacao_valor)
  if (total !== definida) {
    for (const i of (await documentoAtual(admin, contratoId))?.itens ?? []) {
      if (await temRepasseAtivo(admin, i.id)) return { error: 'Já há repasse registrado. Estorne antes de mudar o valor da comissão.' }
    }
  }
  const { error } = await admin.from('contratos_locacao')
    .update({ comissao_intermediacao_valor: total, parceria_mostrar_pix: !!input.mostrar_pix })
    .eq('id', contratoId).eq('user_id', acesso.userId)
  if (error) return { error: erroDoBanco(error) }
  await historico(admin, contratoId, acesso.userId,
    `Parceria: comissão de intermediação ${total == null ? 'calculada pelo aluguel' : `de ${formatarBRL(total)}`}; dados Pix ${input.mostrar_pix ? 'aparecem' : 'não aparecem'} no contrato`,
    { comissao_total: total, mostrar_pix: !!input.mostrar_pix })
  revalidar(contratoId)
  return { ok: true }
}

// ── Repasses ────────────────────────────────────────────────────────

const campo = (fd: FormData, k: string, max = 500): string => {
  const v = fd.get(k)
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

/** Hoje em Cuiabá. Data futura não é pagamento feito. */
const hoje = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10)

function dataPassada(v: string): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && v <= hoje() ? v : null
}

async function anexarComprovante(admin: Admin, userId: string, contratoId: string, file: File): Promise<{ id?: string; path?: string; error?: string }> {
  if (file.size > MAX_FILE) return { error: 'Arquivo maior que 20MB.' }
  if (!MIMES_OK.includes(file.type)) return { error: 'Envie PDF ou imagem (JPG, PNG ou WEBP).' }
  const ext = file.type === 'application/pdf' ? 'pdf' : file.type.split('/')[1]
  const path = `${userId}/${contratoId}/repasse-${crypto.randomUUID()}.${ext}`
  const { error: upErr } = await admin.storage.from(BUCKET)
    .upload(path, new Uint8Array(await file.arrayBuffer()), { contentType: file.type, upsert: false })
  if (upErr) return { error: 'Falha no envio do comprovante. Tente de novo.' }
  const { data, error } = await admin.from('contratos_documentos').insert({
    contrato_id: contratoId, user_id: userId, tipo: 'outro', origem: 'manual',
    nome: file.name.slice(0, 255), nome_original: file.name.slice(0, 255), arquivo_path: path,
    tamanho: file.size, tamanho_bytes: file.size, mime_type: file.type,
    observacoes: 'Comprovante de repasse de comissão a parceiro',
  }).select('id').single()
  if (error || !data) {
    await admin.storage.from(BUCKET).remove([path])
    return { error: 'Falha ao registrar o comprovante.' }
  }
  return { id: data.id, path }
}

/** Reenvio do mesmo formulário: já foi gravado, não grava de novo. */
async function jaRegistrado(admin: Admin, userId: string, chave: string): Promise<boolean> {
  const { data } = await admin.from('contrato_comissao_movimentos').select('id')
    .eq('user_id', userId).eq('chave', chave).maybeSingle()
  return !!data
}

/** Registra uma transferência JÁ FEITA. Não movimenta dinheiro. */
export async function registrarRepasse(fd: FormData): Promise<Resultado> {
  const acesso = await exigirAcessoCRM()
  const admin = createAdminClient()
  const i = await intervenienteDoUsuario(admin, campo(fd, 'interveniente_id', 64), acesso.userId)
  if (!i) return { error: 'Interveniente não encontrado.' }
  const chave = campo(fd, 'chave', 64)
  if (!UUID.test(chave)) return { error: 'Atualize a página e tente de novo.' }
  const data = dataPassada(campo(fd, 'data', 10))
  if (!data) return { error: 'Informe a data do repasse (hoje ou antes).' }
  const centavos = emCentavos(Number(campo(fd, 'valor', 20)))
  if (!(centavos > 0)) return { error: 'Informe o valor repassado.' }

  if (await jaRegistrado(admin, acesso.userId, chave)) return { ok: true }

  const r = await carregarRepasses(admin, i.contrato_id)
  const calc = r?.calculo.itens.find(x => x.id === i.id)
  if (!calc) return { error: 'Este interveniente não participa da comissão.' }
  if (calc.situacao === 'cancelado') return { error: 'O repasse deste parceiro está cancelado.' }
  if (calc.disponivelCentavos <= 0) return { error: 'Não há valor disponível: o primeiro aluguel ainda não foi recebido, ou a parte recebida já foi repassada.' }
  if (centavos > calc.disponivelCentavos) return { error: `O valor passa do disponível para repasse (${formatarBRL(emReais(calc.disponivelCentavos))}).` }

  // Dois registros ao mesmo tempo: só quem leu a versão atual continua.
  const { data: travou } = await admin.from('contrato_intervenientes')
    .update({ versao: i.versao + 1 }).eq('id', i.id).eq('versao', i.versao).select('id')
  if (!travou?.length) return { error: 'Outro repasse deste parceiro acabou de ser registrado. Atualize a página e confira o saldo.' }

  const file = fd.get('file')
  let doc: { id?: string; path?: string; error?: string } = {}
  if (file instanceof File && file.size > 0) {
    doc = await anexarComprovante(admin, acesso.userId, i.contrato_id, file)
    if (doc.error) return { error: doc.error }
  }
  const { error } = await admin.from('contrato_comissao_movimentos').insert({
    user_id: acesso.userId, contrato_id: i.contrato_id, interveniente_id: i.id, tipo: 'repasse',
    valor: emReais(centavos), data, documento_id: doc.id ?? null, observacao: campo(fd, 'observacao') || null, chave,
  })
  if (error) {
    if (doc.id && doc.path) {
      await admin.from('contratos_documentos').delete().eq('id', doc.id)
      await admin.storage.from(BUCKET).remove([doc.path])
    }
    return error.code === '23505' ? { ok: true } : { error: erroDoBanco(error) }
  }
  await historico(admin, i.contrato_id, acesso.userId,
    `Repasse de comissão registrado: ${formatarBRL(emReais(centavos))} para ${i.nome}${doc.id ? ', com comprovante' : ''}`,
    { interveniente_id: i.id, valor: emReais(centavos), data })
  revalidar(i.contrato_id)
  return { ok: true }
}

/** Parte do 1º aluguel que entrou antes de a parcela ser quitada. */
export async function registrarRecebimentoParcial(input: {
  contrato_id: string; valor: number; data: string; observacao?: string; chave: string
}): Promise<Resultado> {
  const acesso = await exigirAcessoCRM()
  const admin = createAdminClient()
  if (!(await contratoDoUsuario(admin, input.contrato_id, acesso.userId))) return { error: 'Contrato não encontrado.' }
  if (!UUID.test(input.chave)) return { error: 'Atualize a página e tente de novo.' }
  const data = dataPassada(input.data)
  if (!data) return { error: 'Informe a data do recebimento (hoje ou antes).' }
  const centavos = emCentavos(input.valor)
  if (!(centavos > 0)) return { error: 'Informe o valor recebido.' }
  if (await jaRegistrado(admin, acesso.userId, input.chave)) return { ok: true }

  const r = await carregarRepasses(admin, input.contrato_id)
  if (!r) return { error: 'Este contrato não tem parceiro com participação na comissão.' }
  if (!r.parcela) return { error: 'O contrato não tem a primeira parcela.' }
  if (!parcelaEmAberto(r.parcela.status_pagamento)) return { error: 'O primeiro aluguel não está em aberto.' }
  const { parcialCentavos } = recebimentoPrimeiroAluguel(r.parcela, r.movimentos)
  if (parcialCentavos + centavos >= emCentavos(r.parcela.valor_total)) {
    return { error: 'Com esse valor o primeiro aluguel fica quitado. Marque a parcela como paga, na lista de parcelas.' }
  }
  const { error } = await admin.from('contrato_comissao_movimentos').insert({
    user_id: acesso.userId, contrato_id: input.contrato_id, tipo: 'recebimento_parcial',
    valor: emReais(centavos), data, observacao: (input.observacao ?? '').trim().slice(0, 500) || null, chave: input.chave,
  })
  if (error) return error.code === '23505' ? { ok: true } : { error: erroDoBanco(error) }
  await historico(admin, input.contrato_id, acesso.userId,
    `Recebimento parcial do primeiro aluguel: ${formatarBRL(emReais(centavos))}`, { valor: emReais(centavos), data })
  revalidar(input.contrato_id)
  return { ok: true }
}

/** Erro não se apaga: estorna, e os dois ficam no histórico. */
export async function estornarMovimento(movimentoId: string, motivo: string): Promise<Resultado> {
  const acesso = await exigirAcessoCRM()
  const admin = createAdminClient()
  if (!UUID.test(movimentoId)) return { error: 'Movimento inválido.' }
  const { data: m } = await admin.from('contrato_comissao_movimentos').select('*')
    .eq('id', movimentoId).eq('user_id', acesso.userId).maybeSingle()
  if (!m || m.tipo === 'estorno') return { error: 'Movimento não encontrado.' }
  const texto = (motivo ?? '').trim().slice(0, 500)
  if (!texto) return { error: 'Diga o motivo do estorno.' }
  const { error } = await admin.from('contrato_comissao_movimentos').insert({
    user_id: acesso.userId, contrato_id: m.contrato_id, interveniente_id: m.interveniente_id, tipo: 'estorno',
    valor: m.valor, data: hoje(), estorna_id: m.id, observacao: texto, chave: crypto.randomUUID(),
  })
  if (error) return { error: error.code === '23505' ? 'Este movimento já foi estornado.' : erroDoBanco(error) }
  await historico(admin, m.contrato_id, acesso.userId,
    `${m.tipo === 'repasse' ? 'Repasse de comissão' : 'Recebimento parcial do primeiro aluguel'} estornado: ${formatarBRL(Number(m.valor))}. Motivo: ${texto}`,
    { movimento_id: m.id, interveniente_id: m.interveniente_id })
  revalidar(m.contrato_id)
  return { ok: true }
}

/** Cancela o direito ao que falta repassar. Com `reativar`, volta atrás. */
export async function cancelarRepasse(intervenienteId: string, motivo: string, reativar = false): Promise<Resultado> {
  const acesso = await exigirAcessoCRM()
  const admin = createAdminClient()
  const i = await intervenienteDoUsuario(admin, intervenienteId, acesso.userId)
  if (!i) return { error: 'Interveniente não encontrado.' }
  const texto = (motivo ?? '').trim().slice(0, 500)
  if (!reativar && !texto) return { error: 'Diga o motivo do cancelamento.' }
  const { error } = await admin.from('contrato_intervenientes').update({
    repasse_cancelado_em: reativar ? null : new Date().toISOString(),
    repasse_cancelado_motivo: reativar ? null : texto,
  }).eq('id', i.id)
  if (error) return { error: erroDoBanco(error) }
  await historico(admin, i.contrato_id, acesso.userId,
    reativar ? `Repasse de comissão de ${i.nome} reativado` : `Repasse de comissão de ${i.nome} cancelado. Motivo: ${texto}`,
    { interveniente_id: i.id })
  revalidar(i.contrato_id)
  return { ok: true }
}

/** Dados de recebimento, pedidos só na hora de pagar. */
export async function dadosParaRepasse(intervenienteId: string): Promise<{
  error?: string; pix_tipo?: string | null; pix_chave?: string | null; beneficiario?: string | null; documento?: string | null; observacoes?: string | null
}> {
  const acesso = await exigirAcessoCRM()
  const i = await intervenienteDoUsuario(createAdminClient(), intervenienteId, acesso.userId)
  if (!i) return { error: 'Interveniente não encontrado.' }
  return {
    pix_tipo: i.pix_tipo, pix_chave: i.pix_chave, beneficiario: i.beneficiario_nome,
    documento: i.beneficiario_documento ? formatarDocumento(i.beneficiario_documento) : null, observacoes: i.observacoes_repasse,
  }
}

/** Link de 5 minutos para o comprovante de um movimento. */
export async function urlComprovanteRepasse(movimentoId: string): Promise<{ url?: string; error?: string }> {
  const acesso = await exigirAcessoCRM()
  if (!UUID.test(movimentoId)) return { error: 'Movimento inválido.' }
  const admin = createAdminClient()
  const { data: m } = await admin.from('contrato_comissao_movimentos').select('documento_id')
    .eq('id', movimentoId).eq('user_id', acesso.userId).maybeSingle()
  if (!m?.documento_id) return { error: 'Sem comprovante.' }
  const { data: doc } = await admin.from('contratos_documentos').select('arquivo_path, nome_original')
    .eq('id', m.documento_id).eq('user_id', acesso.userId).maybeSingle()
  if (!doc?.arquivo_path) return { error: 'Comprovante não encontrado.' }
  const { data } = await admin.storage.from(BUCKET)
    .createSignedUrl(doc.arquivo_path, 300, { download: doc.nome_original ?? 'comprovante.pdf' })
  return data ? { url: data.signedUrl } : { error: 'Falha ao gerar o link.' }
}
