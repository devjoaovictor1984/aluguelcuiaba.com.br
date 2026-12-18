/**
 * Reativação de contrato encerrado ou rescindido (o cliente voltou atrás,
 * ou o encerramento foi engano).
 *
 * Desfaz o que encerrarContrato() gravou. Função pura: quem chama grava e
 * devolve as parcelas (reabrirParcelasCanceladas).
 */

export const STATUS_ENCERRADOS = ['encerrado', 'rescindido']

export function estaEncerrado(status: string | null | undefined): boolean {
  return STATUS_ENCERRADOS.includes(status ?? '')
}

const dia = (d: string | null | undefined) => d?.slice(0, 10) ?? null

/**
 * Encerrar grava a data de saída também em data_termino, e o término
 * original se perde. Quando as duas são iguais o campo volta a null, que é
 * o normal de contrato vigente (a vigência sai de início + duração).
 * Diferentes = o término não foi sobrescrito (renovação): fica.
 *
 * `terminoInformado` vem da tela de edição, que sempre manda o campo: só
 * vale como escolha se for diferente do que já estava gravado.
 */
export function camposReativacao(
  c: { data_termino?: string | null; data_encerramento?: string | null },
  status: 'ativo' | 'inadimplente' = 'ativo',
  terminoInformado?: string | null,
) {
  const atual = dia(c.data_termino)
  const informado = dia(terminoInformado)
  const original = atual === dia(c.data_encerramento) ? null : atual
  return {
    status,
    motivo_encerramento: null,
    data_encerramento: null,
    caucao_devolvida: null,
    data_termino: informado && informado !== atual ? informado : original,
  }
}
