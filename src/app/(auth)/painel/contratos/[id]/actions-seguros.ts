'use server'

/**
 * Seguro fiança e seguro incêndio de um contrato que já existe.
 *
 * Valor negociado depois, seguradora trocada, incêndio incluído ou tirado:
 * nada disso pedia regerar o contrato inteiro. Aqui muda só o seguro.
 *
 *  · Fiança: o valor mensal vai para as parcelas EM ABERTO a partir da
 *    escolhida. Parcela paga, isenta, renegociada ou com o seguro já
 *    repassado à seguradora não muda: é dinheiro que já andou. O seguro
 *    não entra na comissão nem no repasse (ver `calculos.ts`), então só o
 *    seguro e o total da parcela mudam.
 *  · Incêndio: valor anual e data de contratação ficam no contrato; é de
 *    lá que saem o documento, o aviso de vencimento e o financeiro.
 *
 * Documento em assinatura não muda (cancelar o processo destrava).
 * Documento assinado: a cobrança muda, o texto assinado não; o histórico
 * registra e a tela orienta o termo aditivo.
 */
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { exigirAcessoCRM } from '@/lib/crm/acesso'
import { formatarBRL } from '@/lib/formatters'
import { situacaoDocumento } from '@/lib/contratos/intervenientes-dados'
import { atualizarOpcoesGeracao } from './gerar/actions'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATA = /^\d{4}-\d{2}-\d{2}$/
const STATUS_ABERTO = ['pendente', 'atrasado']

export interface SegurosContratoInput {
  fianca: {
    valor_mensal: number
    seguradora: string | null
    apolice: string | null
    /** Primeira parcela que recebe o valor novo. Padrão: a primeira em aberto. */
    a_partir_da_parcela?: number | null
  }
  incendio: {
    /** null ou 0 = o contrato não tem seguro incêndio. */
    valor_anual: number | null
    data_contratacao: string | null
  }
  /** Por que mudou. Vai para o histórico do contrato. */
  motivo?: string | null
}

export type ResultadoSeguros = {
  error?: string
  ok?: boolean
  parcelasAtualizadas?: number
  parcelasMantidas?: number
  /** O contrato já foi assinado: o texto não muda, pede termo aditivo. */
  documentoAssinado?: boolean
  /** false = os seguros foram salvos, mas a cláusula de incêndio do rascunho não trocou. */
  documentoAtualizado?: boolean
}

const dinheiro = (n: unknown): number | null => {
  const v = Number(n)
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : null
}
const texto = (s: string | null | undefined, max: number) => (s ?? '').trim().slice(0, max) || null

export async function atualizarSegurosContrato(contratoId: string, input: SegurosContratoInput): Promise<ResultadoSeguros> {
  const acesso = await exigirAcessoCRM()
  if (!UUID.test(contratoId)) return { error: 'Contrato inválido.' }

  const valorFianca = dinheiro(input.fianca?.valor_mensal ?? 0)
  if (valorFianca == null || valorFianca < 0) return { error: 'Valor do seguro fiança inválido.' }
  if (valorFianca > 100000) return { error: 'Valor do seguro fiança alto demais. Confira o número.' }

  const valorIncendio = input.incendio?.valor_anual == null ? null : dinheiro(input.incendio.valor_anual)
  if (input.incendio?.valor_anual != null && (valorIncendio == null || valorIncendio < 0)) return { error: 'Valor do seguro incêndio inválido.' }
  if (valorIncendio != null && valorIncendio > 1000000) return { error: 'Valor do seguro incêndio alto demais. Confira o número.' }
  const temIncendio = (valorIncendio ?? 0) > 0
  const dataIncendio = temIncendio ? (input.incendio.data_contratacao || null) : null
  if (dataIncendio && !DATA.test(dataIncendio)) return { error: 'Data do seguro incêndio inválida.' }

  const supabase = await createClient()
  const { data: c } = await supabase
    .from('contratos_locacao')
    .select('id, codigo, garantia_tipo, valor_seguro_fianca_mensal, seguro_fianca_seguradora, seguro_fianca_apolice, valor_seguro_incendio_anual, seguro_incendio_data')
    .eq('id', contratoId).eq('user_id', acesso.userId).is('deleted_at', null).maybeSingle()
  if (!c) return { error: 'Contrato não encontrado.' }

  const admin = createAdminClient()
  const { trava, geracaoId } = await situacaoDocumento(admin, contratoId)
  if (trava === 'enviado') {
    return { error: 'O contrato está em assinatura. Cancele o processo de assinatura para mudar os seguros, ou espere concluir e registre por termo aditivo.' }
  }

  const fiancaAntes = Number(c.valor_seguro_fianca_mensal ?? 0)
  const incendioAntes = Number(c.valor_seguro_incendio_anual ?? 0)
  const seguradora = texto(input.fianca?.seguradora, 120)
  const apolice = texto(input.fianca?.apolice, 60)
  const mudouFianca = valorFianca !== fiancaAntes
  const mudouDadosFianca = seguradora !== (c.seguro_fianca_seguradora ?? null) || apolice !== (c.seguro_fianca_apolice ?? null)
  const mudouIncendio = (valorIncendio ?? 0) !== incendioAntes || (dataIncendio ?? null) !== (c.seguro_incendio_data?.slice(0, 10) ?? null)
  if (!mudouFianca && !mudouDadosFianca && !mudouIncendio) return { ok: true, parcelasAtualizadas: 0, parcelasMantidas: 0 }

  // ── Parcelas: só as em aberto recebem o valor novo da fiança ─────────
  let atualizadas = 0
  let mantidas = 0
  if (mudouFianca) {
    const { data: parcelas, error: errP } = await supabase
      .from('parcelas_aluguel')
      .select('id, numero, status_pagamento, status_seguro, valor_seguro, valor_total')
      .eq('contrato_id', contratoId).order('numero', { ascending: true })
    if (errP) return { error: 'Não consegui ler as parcelas. Tente de novo.' }
    const lista = parcelas ?? []
    const abertas = lista.filter(p => STATUS_ABERTO.includes(p.status_pagamento))
    // Sem parcela em aberto, muda só o valor de referência do contrato.
    const aPartir = input.fianca.a_partir_da_parcela ?? abertas[0]?.numero ?? Infinity
    for (const p of lista) {
      if (p.numero < aPartir) continue
      const seguroAntes = Number(p.valor_seguro ?? 0)
      if (!STATUS_ABERTO.includes(p.status_pagamento) || p.status_seguro === 'pago') {
        if (seguroAntes !== valorFianca) mantidas++
        continue
      }
      if (seguroAntes === valorFianca) continue
      const total = Math.round((Number(p.valor_total) - seguroAntes + valorFianca) * 100) / 100
      const { error } = await supabase.from('parcelas_aluguel').update({
        valor_seguro: valorFianca,
        valor_total: total,
        status_seguro: valorFianca > 0 ? (p.status_seguro === 'sem_seguro' ? 'pendente' : p.status_seguro) : 'sem_seguro',
      }).eq('id', p.id).eq('contrato_id', contratoId)
      if (error) return { error: `Parei na parcela #${p.numero}: não consegui atualizar. As anteriores já estão com o valor novo; salve de novo para terminar.`, parcelasAtualizadas: atualizadas }
      atualizadas++
    }
  }

  // ── Contrato ─────────────────────────────────────────────────────────
  const { error: errC } = await supabase.from('contratos_locacao').update({
    valor_seguro_fianca_mensal: valorFianca,
    seguro_fianca_seguradora: seguradora,
    seguro_fianca_apolice: apolice,
    valor_seguro_incendio_anual: temIncendio ? valorIncendio : null,
    seguro_incendio_data: dataIncendio,
    updated_at: new Date().toISOString(),
  }).eq('id', contratoId).eq('user_id', acesso.userId)
  if (errC) return { error: 'Não consegui salvar os seguros no contrato. Tente de novo.' }

  // Rascunho do documento acompanha: a cláusula de incêndio entra ou sai
  // pelo mesmo caminho do editor, que troca a cláusula dentro da cópia do
  // contrato sem mexer nas outras. O "embutido no pacote", escolhido à mão
  // no editor, é respeitado. Os valores saem do contrato na hora do PDF.
  let documentoAtualizado = true
  if (!trava && geracaoId && (incendioAntes > 0) !== temIncendio) {
    const { data: g } = await admin.from('contrato_geracoes')
      .select('tipo_seguro_incendio, saida_sem_multa_12m').eq('id', geracaoId).eq('user_id', acesso.userId).maybeSingle()
    const novoTipo = temIncendio ? (g?.tipo_seguro_incendio === 'embutido_pacote' ? 'embutido_pacote' : 'cobrado_parte') : 'dispensado'
    if (g && g.tipo_seguro_incendio !== novoTipo) {
      const r = await atualizarOpcoesGeracao(geracaoId, { tipo_seguro_incendio: novoTipo, saida_sem_multa_12m: !!g.saida_sem_multa_12m })
      if (r.error) documentoAtualizado = false
    }
  }

  // ── Histórico ────────────────────────────────────────────────────────
  const partes: string[] = []
  if (mudouFianca) partes.push(`seguro fiança ${formatarBRL(fiancaAntes)} → ${formatarBRL(valorFianca)}/mês${atualizadas ? ` em ${atualizadas} parcela${atualizadas === 1 ? '' : 's'}` : ''}`)
  if (mudouDadosFianca) partes.push('seguradora/apólice da fiança atualizadas')
  if (mudouIncendio) {
    partes.push(!temIncendio ? 'seguro incêndio retirado'
      : incendioAntes > 0 ? `seguro incêndio ${formatarBRL(incendioAntes)} → ${formatarBRL(valorIncendio ?? 0)}/ano`
      : `seguro incêndio incluído: ${formatarBRL(valorIncendio ?? 0)}/ano`)
  }
  const motivo = texto(input.motivo, 300)
  await admin.from('eventos_contrato').insert({
    contrato_id: contratoId, user_id: acesso.userId, tipo: 'contrato_atualizado',
    descricao: `Seguros: ${partes.join('; ')}${motivo ? ` (${motivo})` : ''}${trava === 'assinado' ? ' — contrato já assinado, formalizar por termo aditivo' : ''}`,
    metadata: {
      seguro_fianca: { antes: fiancaAntes, depois: valorFianca },
      seguro_incendio: { antes: incendioAntes || null, depois: temIncendio ? valorIncendio : null },
      parcelas_atualizadas: atualizadas, parcelas_mantidas: mantidas, documento: trava,
    },
  })

  revalidatePath(`/painel/contratos/${contratoId}`)
  revalidatePath(`/painel/contratos/${contratoId}/gerar`)
  revalidatePath('/painel/financeiro')
  revalidatePath('/painel/inicio')
  return { ok: true, parcelasAtualizadas: atualizadas, parcelasMantidas: mantidas, documentoAssinado: trava === 'assinado', documentoAtualizado }
}
