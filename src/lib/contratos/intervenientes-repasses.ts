/**
 * Situação dos repasses aos parceiros, montada do banco. Nada disto é
 * gravado: sai da partilha, da 1ª parcela e dos movimentos.
 *
 * Contrato em assinatura ou assinado usa a partilha da foto: mudar a taxa
 * ou regerar parcelas depois não altera o que foi combinado.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { calcularRepasses, emCentavos, type MovimentoComissao, type ParcelaBase } from './intervenientes'
import { documentoVigente } from './intervenientes-dados'
import { somarDiasUteis } from './usuario-autorizado'

export interface MovimentoDetalhe extends MovimentoComissao {
  observacao: string | null
  documento_id: string | null
  created_at: string
}

export interface RepassesContrato {
  comissaoTotal: number
  parcela: (ParcelaBase & { vencimento: string }) | null
  movimentos: MovimentoDetalhe[]
  calculo: ReturnType<typeof calcularRepasses>
  nomes: Record<string, string>
  /** Data-limite do repasse de cada parceiro, quando já houve recebimento. */
  prazos: Record<string, string | null>
}

/** null = contrato sem parceiro com participação na comissão. */
export async function carregarRepasses(sb: SupabaseClient, contratoId: string): Promise<RepassesContrato | null> {
  const doc = await documentoVigente(sb, contratoId)
  const participantes = (doc?.itens ?? []).filter(i => i.participa_comissao)
  if (!doc || participantes.length === 0) return null

  const [{ data: parcelas }, { data: movs }, { data: cancelados }] = await Promise.all([
    sb.from('parcelas_aluguel')
      .select('status_pagamento, valor_total, valor_pago, juros_multa, desconto, data_pagamento, acordo_id, vencimento')
      .eq('contrato_id', contratoId).order('numero', { ascending: true }).limit(1),
    sb.from('contrato_comissao_movimentos')
      .select('id, tipo, interveniente_id, valor, data, estorna_id, observacao, documento_id, created_at')
      .eq('contrato_id', contratoId).order('created_at', { ascending: true }),
    sb.from('contrato_intervenientes').select('id')
      .eq('contrato_id', contratoId).not('repasse_cancelado_em', 'is', null),
  ])
  const parcela = (parcelas?.[0] as RepassesContrato['parcela']) ?? null
  const movimentos = ((movs ?? []) as MovimentoDetalhe[]).map(m => ({ ...m, valor: Number(m.valor) }))
  const idsCancelados = new Set((cancelados ?? []).map(c => c.id))
  const calculo = calcularRepasses({
    totalCentavos: emCentavos(doc.comissao_total),
    participantes: participantes.map(i => ({ id: i.id, percentual: i.comissao_percentual, cancelado: idsCancelados.has(i.id) })),
    parcela,
    movimentos,
  })
  return {
    comissaoTotal: doc.comissao_total, parcela, movimentos, calculo,
    nomes: Object.fromEntries(participantes.map(i => [i.id, i.nome])),
    prazos: Object.fromEntries(participantes.map(i => [
      i.id,
      calculo.recebidoEm && i.prazo_repasse_dias_uteis != null ? somarDiasUteis(calculo.recebidoEm, i.prazo_repasse_dias_uteis) : null,
    ])),
  }
}
