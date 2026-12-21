/**
 * Leitura dos intervenientes no banco. Uma fonte só para PDF, editor,
 * checklist, assinatura e financeiro.
 *
 * Contrato em assinatura ou assinado usa a FOTO guardada na geração
 * (`intervenientes_snapshot`), nunca o cadastro atual. Geração sem foto é
 * contrato sem interveniente: é o que protege os contratos antigos.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { comissaoSugerida, type DocumentoIntervenientes, type IntervenienteDoc } from './intervenientes'

const COLUNAS_DOC =
  'id, tipo_pessoa, nome, nome_fantasia, cpf_cnpj, rg, creci, creci_uf, representante_nome, representante_cpf, ' +
  'participacao, participacao_descricao, participa_comissao, comissao_percentual, prazo_repasse_dias_uteis, ' +
  'pix_tipo, pix_chave, beneficiario_nome, beneficiario_documento'

/** Como está o cadastro agora. `null` = contrato sem interveniente. */
export async function documentoAtual(sb: SupabaseClient, contratoId: string): Promise<DocumentoIntervenientes | null> {
  const [{ data: linhas }, { data: c }] = await Promise.all([
    sb.from('contrato_intervenientes').select(COLUNAS_DOC)
      .eq('contrato_id', contratoId).is('removido_em', null)
      .order('ordem', { ascending: true }).order('created_at', { ascending: true }),
    sb.from('contratos_locacao')
      .select('valor_aluguel, taxa_admin_tipo, taxa_admin_valor, primeira_parcela_cheia, comissao_intermediacao_valor, parceria_mostrar_pix')
      .eq('id', contratoId).maybeSingle(),
  ])
  if (!linhas?.length || !c) return null
  const mostrarPix = !!c.parceria_mostrar_pix
  return {
    versao: 1,
    comissao_total: c.comissao_intermediacao_valor != null ? Number(c.comissao_intermediacao_valor) : comissaoSugerida(c),
    mostrar_pix: mostrarPix,
    itens: (linhas as unknown as IntervenienteDoc[]).map(i => ({
      ...i,
      comissao_percentual: Number(i.comissao_percentual) || 0,
      // Fora do documento, o Pix não viaja junto: nem no snapshot.
      ...(mostrarPix ? {} : { pix_tipo: null, pix_chave: null, beneficiario_nome: null, beneficiario_documento: null }),
    })),
  }
}

export type Trava = 'enviado' | 'assinado' | null

/** Em assinatura ou assinado o documento não muda mais. */
export async function situacaoDocumento(
  sb: SupabaseClient, contratoId: string,
): Promise<{ trava: Trava; geracaoId: string | null; snapshot: DocumentoIntervenientes | null }> {
  const { data: geracoes } = await sb
    .from('contrato_geracoes').select('id, status, intervenientes_snapshot')
    .eq('contrato_id', contratoId).order('created_at', { ascending: false })
  const lista = geracoes ?? []
  if (lista.length === 0) return { trava: null, geracaoId: null, snapshot: null }
  const { data: procs } = await sb
    .from('contrato_assinaturas').select('contrato_id, status')
    .eq('tipo_contrato', 'locacao').in('contrato_id', lista.map(g => g.id)).neq('status', 'cancelado')
  const travada = lista.find(g => g.status === 'assinado' || procs?.some(p => p.contrato_id === g.id && p.status === 'concluido'))
  const enviada = lista.find(g => procs?.some(p => p.contrato_id === g.id))
  const g = travada ?? enviada ?? lista[0]
  return {
    trava: travada ? 'assinado' : enviada ? 'enviado' : null,
    geracaoId: g.id,
    snapshot: (g.intervenientes_snapshot as DocumentoIntervenientes | null) ?? null,
  }
}

/** O que vale no documento: a foto, se ele já saiu; senão, o cadastro. */
export async function documentoVigente(sb: SupabaseClient, contratoId: string): Promise<DocumentoIntervenientes | null> {
  const s = await situacaoDocumento(sb, contratoId)
  return s.trava ? s.snapshot : documentoAtual(sb, contratoId)
}

/**
 * Guarda a foto na geração que vai para assinatura. `antes` é a situação
 * lida ANTES de criar o processo. Se o contrato já estava travado, vale a
 * foto que existe: outra geração do mesmo contrato recebe uma cópia dela.
 */
export async function fotografarIntervenientes(
  sb: SupabaseClient, geracaoId: string, contratoId: string,
  antes: Awaited<ReturnType<typeof situacaoDocumento>>,
): Promise<string | null> {
  const falhou = 'Não consegui guardar os intervenientes do contrato. Tente de novo.'
  if (antes.trava && antes.geracaoId === geracaoId) return null
  // Falha de leitura não pode virar "contrato sem intervenientes".
  const { count, error: erroLeitura } = await sb.from('contrato_intervenientes')
    .select('id', { count: 'exact', head: true }).eq('contrato_id', contratoId).is('removido_em', null)
  if (erroLeitura) return falhou
  const doc = antes.trava ? antes.snapshot : await documentoAtual(sb, contratoId)
  if (!antes.trava && (doc?.itens.length ?? 0) !== (count ?? 0)) return falhou
  const { error } = await sb.from('contrato_geracoes').update({ intervenientes_snapshot: doc }).eq('id', geracaoId)
  return error ? falhou : null
}

type Contato = { email?: string | null; telefone?: string | null }

/**
 * E-mail e telefone que faltam no interveniente vêm do cadastro do cliente
 * ligado a ele. O interveniente guarda a própria cópia (pode ter um contato
 * só deste contrato), mas campo vazio nunca fica vazio se o cadastro tem.
 * E-mail e telefone não saem no documento: completar não mexe em contrato.
 */
export async function comContatoDoCadastro<T extends Contato & { pessoa_id?: string | null }>(
  sb: SupabaseClient, userId: string, linhas: T[],
): Promise<T[]> {
  const ids = [...new Set(linhas.filter(l => l.pessoa_id && (!l.email || !l.telefone)).map(l => l.pessoa_id as string))]
  if (ids.length === 0) return linhas
  const { data } = await sb.from('pessoas').select('id, email, telefone, whatsapp')
    .eq('user_id', userId).in('id', ids)
  const porId = new Map((data ?? []).map(p => [p.id as string, p]))
  return linhas.map(l => {
    const p = l.pessoa_id ? porId.get(l.pessoa_id) : undefined
    if (!p) return l
    const email = (p.email ?? '').trim().toLowerCase() || null
    const telefone = String(p.whatsapp || p.telefone || '').replace(/\D/g, '') || null
    return { ...l, email: l.email || email, telefone: l.telefone || telefone }
  })
}
