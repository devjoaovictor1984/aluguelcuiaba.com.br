'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  CheckCircle2, Clock, AlertTriangle, X, Loader2, Send, Shield, DollarSign, FileText,
  ShieldAlert,
} from 'lucide-react'
import { InputMoeda } from '@/components/inputs/input-mascarado'
import { parseMoney, formatarBRL, formatarData } from '@/lib/formatters'
import { codigoBoleto } from '@/lib/crm/calculos'
import { CodigoBoletoCopia } from '@/components/codigo-boleto-copia'
import {
  marcarPagamento, desfazerPagamento, alternarRepasse, alternarSeguro, alternarBoletoEnviado,
} from '../../actions'

export interface Parcela {
  id: string
  numero: number
  mes_referencia: string
  vencimento: string
  valor_aluguel: number
  valor_seguro: number
  valor_total: number
  valor_comissao: number
  valor_repasse_proprietario: number
  status_pagamento: 'pendente' | 'pago' | 'atrasado' | 'isento' | 'renegociado' | 'cancelada'
  cancelada_motivo?: string | null
  status_repasse: 'pendente' | 'pago'
  status_seguro: 'pendente' | 'pago' | 'sem_seguro'
  boleto_enviado: boolean | null
  data_pagamento: string | null
  valor_pago: number | null
  juros_multa: number | null
  desconto: number | null
  observacoes: string | null
  /** v102 — quem pagou. 'seguradora' = coberta por sinistro. */
  pago_por?: 'locatario' | 'seguradora' | null
  /** v109 — quitada num acordo de quitação. */
  acordo_id?: string | null
}

interface Props {
  parcela: Parcela
  codigoContrato: string
  /** Há sinistro aberto no contrato: o modal passa a perguntar quem pagou. */
  sinistroAberto?: boolean
  /** Contrato com seguro fiança: mostra a coluna do valor do seguro. */
  mostrarSeguro?: boolean
}

const HOJE = (): string => new Date().toISOString().slice(0, 10)

export function ParcelaRow({ parcela, codigoContrato, sinistroAberto = false, mostrarSeguro = false }: Props) {
  const router = useRouter()
  const [modalAberto, setModalAberto] = useState(false)
  const [isPending, startTransition] = useTransition()

  const cancelada = parcela.status_pagamento === 'cancelada'
  const pagaPelaSeguradora = parcela.pago_por === 'seguradora'
  // Cancelada nao esta atrasada: deixou de ser devida.
  const atrasada = !cancelada && parcela.status_pagamento !== 'pago'
    && new Date(parcela.vencimento) < new Date()

  const togglePagamento = () => {
    if (parcela.status_pagamento === 'pago') {
      if (!confirm('Desfazer este pagamento?')) return
      startTransition(async () => {
        const r = await desfazerPagamento(parcela.id)
        if (r.error) alert(r.error)
        router.refresh()
      })
    } else {
      // Abre modal pra confirmar com data e valor
      setModalAberto(true)
    }
  }

  const toggleRepasse = () => {
    if (parcela.status_repasse === 'pago' && !confirm('Desfazer o repasse?')) return
    startTransition(async () => {
      await alternarRepasse(parcela.id, parcela.status_repasse === 'pago' ? 'pendente' : 'pago')
      router.refresh()
    })
  }

  const toggleSeguro = () => {
    if (parcela.status_seguro === 'sem_seguro') return
    const novo = parcela.status_seguro === 'pago' ? 'pendente' : 'pago'
    startTransition(async () => {
      await alternarSeguro(parcela.id, novo)
      router.refresh()
    })
  }

  const toggleBoleto = () => {
    startTransition(async () => {
      await alternarBoletoEnviado(parcela.id, !parcela.boleto_enviado)
      router.refresh()
    })
  }

  return (
    <>
      <tr
        className={`border-t border-gray-50 hover:bg-gray-50 ${cancelada ? 'opacity-45' : ''}`}
        title={cancelada ? (parcela.cancelada_motivo ?? 'Parcela cancelada') : undefined}
      >
        <td className="px-3 py-2 text-gray-500 font-mono text-xs">{parcela.numero}</td>
        <td className="px-3 py-2">
          <CodigoBoletoCopia codigo={codigoBoleto(codigoContrato, parcela.numero)} />
        </td>
        <td className={`px-3 py-2 text-xs ${atrasada ? 'text-red-600 font-semibold' : 'text-gray-700'}`}>
          {formatarData(parcela.vencimento)}
          {cancelada && (
            <span className="ml-1 text-[10px] font-bold uppercase text-gray-400">cancelada</span>
          )}
          {parcela.acordo_id && (
            <span
              className="ml-1 text-[10px] font-bold uppercase text-amber-800 bg-amber-50 px-1 py-0.5 rounded"
              title={`Quitada em acordo: pagou ${formatarBRL(parcela.valor_pago ?? 0)}, desconto de ${formatarBRL(parcela.desconto ?? 0)}`}
            >
              acordo
            </span>
          )}
          {pagaPelaSeguradora && (
            <span
              className="ml-1 text-[10px] font-bold uppercase text-blue-700 bg-blue-50 px-1 py-0.5 rounded"
              title="Paga pela seguradora em sinistro — o locatário deve esse valor à seguradora"
            >
              seguradora
            </span>
          )}
        </td>
        <td className={`px-3 py-2 text-right text-xs font-medium ${cancelada ? 'line-through' : ''}`}>
          {formatarBRL(parcela.valor_total)}
        </td>
        {mostrarSeguro && (
          <td className={`px-3 py-2 text-right text-xs ${Number(parcela.valor_seguro) > 0 ? 'text-sky-700' : 'text-gray-300'}`}>
            {Number(parcela.valor_seguro) > 0 ? formatarBRL(parcela.valor_seguro) : '—'}
          </td>
        )}
        <td className="px-3 py-2 text-right text-xs text-violet-700">{formatarBRL(parcela.valor_comissao)}</td>
        <td className="px-3 py-2 text-right text-xs text-green-700">{formatarBRL(parcela.valor_repasse_proprietario)}</td>

        {/* Pgto */}
        <td className="px-2 py-2 text-center">
          <button
            type="button"
            onClick={togglePagamento}
            disabled={isPending}
            title={parcela.status_pagamento === 'pago'
              ? `Pago em ${formatarData(parcela.data_pagamento)} · clique p/ desfazer`
              : atrasada ? 'Atrasada · clique p/ marcar como paga' : 'Marcar como paga'}
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
              parcela.status_pagamento === 'pago' ? 'bg-green-100 hover:bg-green-200 text-green-700' :
              atrasada ? 'bg-red-100 hover:bg-red-200 text-red-600' :
              'bg-gray-100 hover:bg-gray-200 text-gray-400'
            }`}
          >
            {isPending ? <Loader2 size={12} className="animate-spin" /> :
              parcela.status_pagamento === 'pago' ? <CheckCircle2 size={14} /> :
              atrasada ? <AlertTriangle size={14} /> :
              <Clock size={14} />}
          </button>
        </td>

        {/* Repasse */}
        <td className="px-2 py-2 text-center">
          <button
            type="button"
            onClick={toggleRepasse}
            disabled={isPending}
            title={parcela.status_repasse === 'pago' ? 'Repasse feito · clique p/ desfazer' : 'Marcar repasse como feito'}
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
              parcela.status_repasse === 'pago' ? 'bg-green-100 hover:bg-green-200 text-green-700' :
              'bg-gray-100 hover:bg-gray-200 text-gray-400'
            }`}
          >
            {parcela.status_repasse === 'pago' ? <CheckCircle2 size={14} /> : <DollarSign size={14} />}
          </button>
        </td>

        {/* Seguro */}
        <td className="px-2 py-2 text-center">
          {parcela.status_seguro === 'sem_seguro' ? (
            <span className="text-[10px] text-gray-300">—</span>
          ) : (
            <button
              type="button"
              onClick={toggleSeguro}
              disabled={isPending}
              title={parcela.status_seguro === 'pago' ? 'Seguradora paga · clique p/ desfazer' : 'Marcar seguro como pago'}
              className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
                parcela.status_seguro === 'pago' ? 'bg-blue-100 hover:bg-blue-200 text-blue-700' :
                'bg-gray-100 hover:bg-gray-200 text-gray-400'
              }`}
            >
              {parcela.status_seguro === 'pago' ? <CheckCircle2 size={14} /> : <Shield size={14} />}
            </button>
          )}
        </td>

        {/* Boleto enviado */}
        <td className="px-2 py-2 text-center">
          <button
            type="button"
            onClick={toggleBoleto}
            disabled={isPending}
            title={parcela.boleto_enviado ? 'Boleto enviado · clique p/ desfazer' : 'Marcar boleto como enviado'}
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
              parcela.boleto_enviado ? 'bg-violet-100 hover:bg-violet-200 text-violet-700' :
              'bg-gray-100 hover:bg-gray-200 text-gray-400'
            }`}
          >
            <Send size={13} />
          </button>
        </td>

        {/* Recibo PDF — quitação de quem pagou. Coberta pela seguradora
            não gera recibo: quitaria o locatário de uma dívida que
            simplesmente trocou de credor. */}
        <td className="px-2 py-2 text-center">
          {pagaPelaSeguradora ? (
            <span
              title="Pagamento da seguradora não gera recibo para o locatário — ele passou a dever à seguradora"
              className="w-7 h-7 rounded-lg flex items-center justify-center bg-gray-50 text-gray-300 inline-flex cursor-not-allowed"
            >
              <FileText size={13} />
            </span>
          ) : (
            <a
              href={`/api/recibos/${parcela.id}`}
              target="_blank"
              rel="noopener noreferrer"
              title="Abrir recibo em PDF (nova aba)"
              className="w-7 h-7 rounded-lg flex items-center justify-center transition-colors bg-gray-100 hover:bg-pink-100 text-gray-400 hover:text-pink-700 inline-flex"
            >
              <FileText size={13} />
            </a>
          )}
        </td>
      </tr>

      {modalAberto && (
        <ModalPagamento
          parcela={parcela}
          sinistroAberto={sinistroAberto}
          onFechar={() => setModalAberto(false)}
          onConfirmou={() => { setModalAberto(false); router.refresh() }}
        />
      )}
    </>
  )
}

function ModalPagamento({
  parcela, sinistroAberto, onFechar, onConfirmou,
}: {
  parcela: Parcela
  sinistroAberto: boolean
  onFechar: () => void
  onConfirmou: () => void
}) {
  const [data, setData] = useState(HOJE())
  const [valorPago, setValorPago] = useState(
    parcela.valor_total.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  )
  const [juros, setJuros] = useState('')
  const [desconto, setDesconto] = useState('')
  const [obs, setObs] = useState('')
  // Com sinistro aberto, a seguradora é a resposta mais provável — mas
  // não a automática: o locatário pode ter pago a parcela do mês mesmo
  // devendo as anteriores, e é justamente assim que o sinistro encerra.
  const [pagoPor, setPagoPor] = useState<'locatario' | 'seguradora'>('locatario')
  const [erro, setErro] = useState('')
  const [isPending, startTransition] = useTransition()

  const confirmar = () => {
    setErro('')
    if (!data) { setErro('Informe a data do pagamento.'); return }
    const valor = parseMoney(valorPago)
    if (!valor) { setErro('Valor pago inválido.'); return }

    startTransition(async () => {
      const r = await marcarPagamento({
        parcela_id: parcela.id,
        data_pagamento: data,
        valor_pago: valor,
        juros_multa: parseMoney(juros),
        desconto: parseMoney(desconto),
        observacoes: obs || undefined,
        pago_por: sinistroAberto ? pagoPor : 'locatario',
      })
      if (r.error) { setErro(r.error); return }
      onConfirmou()
    })
  }

  return (
    <tr>
      <td colSpan={11} className="p-0">
        <div className="fixed inset-0 bg-black/50 z-40 flex items-center justify-center p-4" onClick={onFechar}>
          <div className="bg-white rounded-2xl shadow-xl p-5 max-w-md w-full" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-4">
              <div>
                <h3 className="font-bold text-gray-900">Confirmar pagamento</h3>
                <p className="text-xs text-gray-500">Parcela #{parcela.numero} · vencimento {formatarData(parcela.vencimento)}</p>
              </div>
              <button onClick={onFechar} className="text-gray-400 hover:text-gray-600">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3">
              {sinistroAberto && (
                <div>
                  <label className="text-xs font-medium text-gray-600 block mb-1">Quem pagou *</label>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      { v: 'locatario' as const, rotulo: 'Locatário' },
                      { v: 'seguradora' as const, rotulo: 'Seguradora' },
                    ]).map(op => (
                      <button
                        key={op.v}
                        type="button"
                        onClick={() => setPagoPor(op.v)}
                        className={`px-3 py-2 rounded-lg text-sm font-semibold ring-1 transition-colors ${
                          pagoPor === op.v
                            ? 'ring-violet-600 bg-violet-50 text-violet-800'
                            : 'ring-gray-200 text-gray-600 hover:bg-gray-50'
                        }`}
                      >
                        {op.rotulo}
                      </button>
                    ))}
                  </div>
                  {pagoPor === 'seguradora' && (
                    <p className="text-[11px] text-blue-700 mt-1 leading-snug flex gap-1">
                      <ShieldAlert size={13} className="shrink-0 mt-0.5" />
                      <span>
                        Entra no sinistro aberto. Não gera recibo para o locatário — ele passa a dever
                        esse valor à seguradora, que cobra por fora.
                      </span>
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Data do pagamento *</label>
                <input type="date" value={data} onChange={e => setData(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm" />
              </div>

              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Valor pago *</label>
                <InputMoeda value={valorPago} onChange={setValorPago}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm" />
                <p className="text-[11px] text-gray-400 mt-0.5">Valor do boleto: {formatarBRL(parcela.valor_total)}</p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-gray-600 block mb-1">Juros/Multa</label>
                  <InputMoeda value={juros} onChange={setJuros}
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600 block mb-1">Desconto</label>
                  <InputMoeda value={desconto} onChange={setDesconto}
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm" />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Observações</label>
                <input value={obs} onChange={e => setObs(e.target.value)} placeholder="Opcional"
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm" />
              </div>

              {erro && <p className="text-xs text-red-600">{erro}</p>}
            </div>

            <div className="flex justify-end gap-2 mt-5">
              <button onClick={onFechar} disabled={isPending}
                className="text-sm text-gray-500 hover:text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-100">
                Cancelar
              </button>
              <button onClick={confirmar} disabled={isPending}
                className="flex items-center gap-2 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white text-sm font-semibold px-5 py-2 rounded-lg">
                {isPending && <Loader2 size={14} className="animate-spin" />}
                Confirmar pagamento
              </button>
            </div>
          </div>
        </div>
      </td>
    </tr>
  )
}
