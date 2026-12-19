import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { rodarChecklist, contagem, bloqueiaGeracao, type DadosChecklist } from '@/lib/contratos/checklist'
import { verificarUsuarioAutorizado, verificacaoDosVinculos } from '@/lib/contratos/usuario-autorizado'
import { automaticasVigentes, verificarClausulasVazias, verificarDuplicidades } from '@/lib/contratos/documento-textos'
import { verificarIntervenientes } from '@/lib/contratos/intervenientes'
import { documentoVigente } from '@/lib/contratos/intervenientes-dados'
import { carregarClausulasAutomaticas } from '@/lib/contratos/clausulas-automaticas'

export const dynamic = 'force-dynamic'

/**
 * GET /api/contratos/[geracaoId]/checklist
 * Retorna a lista de validações antes de gerar o PDF.
 * Informativo — não bloqueia a geração no servidor (cliente decide).
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ geracaoId: string }> },
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const { geracaoId } = await params
  const admin = createAdminClient()

  const { data: geracao } = await admin
    .from('contrato_geracoes')
    .select('id, user_id, contrato_id, clausulas')
    .eq('id', geracaoId)
    .maybeSingle()

  if (!geracao || geracao.user_id !== user.id) {
    return NextResponse.json({ error: 'Geração não encontrada' }, { status: 404 })
  }

  const { data: contrato } = await admin
    .from('contratos_locacao')
    .select(`
      tipo_atuacao, tipo_mobilia, tem_inventario_bens, aceita_pet,
      garantia_tipo, caucao_valor, finalidade, seguradora_ciente_usuario_em,
      seguro_fianca_seguradora, seguro_fianca_contratacao,
      data_inicio, data_termino, duracao_meses, valor_aluguel, dia_vencimento,
      proprietario:pessoas!proprietario_id(nome, cpf_cnpj),
      inquilino:pessoas!inquilino_id(nome, cpf_cnpj),
      fiador:pessoas!fiador_id(nome),
      imovel:imoveis(endereco_resumido, endereco_numero, endereco_complemento)
    `)
    .eq('id', geracao.contrato_id)
    .maybeSingle()

  if (!contrato) return NextResponse.json({ error: 'Contrato não encontrado' }, { status: 404 })

  // Dados da administradora, pra checar CNPJ/CRECI-J.
  //
  // `perfis` é chaveada pelo id do usuário — é assim em todo o resto do
  // projeto. Aqui estava filtrando por `user_id`, coluna que não existe:
  // a consulta nunca devolvia nada e o checklist acusava CNPJ e CRECI-J
  // vazios mesmo com os dois preenchidos no perfil (e impressos no PDF,
  // que lê o perfil pelo id, do jeito certo).
  const { data: perfil } = await admin
    .from('perfis')
    .select('cnpj, creci_juridico')
    .eq('id', user.id)
    .maybeSingle()

  const prop = Array.isArray(contrato.proprietario) ? contrato.proprietario[0] : contrato.proprietario
  const inq = Array.isArray(contrato.inquilino) ? contrato.inquilino[0] : contrato.inquilino
  const fia = Array.isArray(contrato.fiador) ? contrato.fiador[0] : contrato.fiador
  const imv = Array.isArray(contrato.imovel) ? contrato.imovel[0] : contrato.imovel

  const enderecoPartes = imv
    ? [imv.endereco_resumido, imv.endereco_numero, imv.endereco_complemento].filter(Boolean).join(', ')
    : null

  const dados: DadosChecklist = {
    tipo_atuacao: (contrato.tipo_atuacao ?? 'administracao') as DadosChecklist['tipo_atuacao'],
    admin_cnpj: perfil?.cnpj ?? null,
    admin_creci_juridico: perfil?.creci_juridico ?? null,
    tipo_mobilia: (contrato.tipo_mobilia ?? 'sem') as DadosChecklist['tipo_mobilia'],
    tem_inventario_bens: contrato.tem_inventario_bens ?? false,
    locador_nome: prop?.nome ?? null,
    locador_cpf: prop?.cpf_cnpj ?? null,
    locatario_nome: inq?.nome ?? null,
    locatario_cpf: inq?.cpf_cnpj ?? null,
    imovel_endereco: enderecoPartes || null,
    garantia_tipo: contrato.garantia_tipo ?? null,
    fiador_nome: fia?.nome ?? null,
    seguro_fianca_seguradora: contrato.seguro_fianca_seguradora ?? null,
    seguro_fianca_contratacao: contrato.seguro_fianca_contratacao ?? null,
    caucao_valor: contrato.caucao_valor ?? null,
    data_inicio: contrato.data_inicio ?? null,
    data_termino: contrato.data_termino ?? null,
    duracao_meses: contrato.duracao_meses ?? null,
    valor_aluguel: contrato.valor_aluguel ?? null,
    dia_vencimento: contrato.dia_vencimento ?? null,
  }

  const { data: vinculos } = await admin
    .from('contratos_moradores')
    .select('papel, mora_no_imovel, consumos_titular, atividade_no_imovel, pessoa:pessoas(nome, cpf_cnpj)')
    .eq('contrato_id', geracao.contrato_id)

  // Cláusulas do documento: vazias (saem do PDF) e possíveis duplicidades
  // com as automáticas ou entre si. Só alerta, nunca remove.
  const snapshot = ((geracao.clausulas ?? []) as Array<{ titulo: string; corpo: string; origem?: string | null }>)
  const automaticas = await carregarClausulasAutomaticas(admin, geracao.contrato_id)
  const automaticasAtivas = automaticasVigentes(snapshot, automaticas)

  const itens = [
    ...rodarChecklist(dados),
    ...verificarClausulasVazias(snapshot),
    ...verificarDuplicidades(snapshot, automaticasAtivas),
    ...verificarIntervenientes(await documentoVigente(admin, geracao.contrato_id), snapshot),
    ...verificarUsuarioAutorizado(verificacaoDosVinculos(vinculos, {
      finalidade: (contrato.finalidade ?? 'residencial') as 'residencial' | 'comercial' | 'misto',
      garantia_tipo: contrato.garantia_tipo ?? null,
      seguradora_ciente_usuario_em: contrato.seguradora_ciente_usuario_em ?? null,
      locatario_cpf_cnpj: inq?.cpf_cnpj ?? null,
    })),
  ]
  return NextResponse.json({
    itens,
    contagem: contagem(itens),
    bloqueia: bloqueiaGeracao(itens),
  })
}
