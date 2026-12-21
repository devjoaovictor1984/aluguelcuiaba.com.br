'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ShieldCheck, Flame, Pencil, X, Loader2, AlertCircle, Lock } from 'lucide-react'
import { InputMoeda } from '@/components/inputs/input-mascarado'
import { parseMoney, formatarBRL } from '@/lib/formatters'
import { atualizarSegurosContrato, type ResultadoSeguros } from '../actions-seguros'

interface ParcelaAberta { numero: number; mes_referencia: string; valor_seguro: number; seguro_pago: boolean }

interface Props {
  contratoId: string
  contratoCodigo: string
  garantiaTipo: string
  fianca: { valor: number; seguradora: string | null; apolice: string | null }
  incendio: { valor: number | null; data: string | null }
  parcelasAbertas: ParcelaAberta[]
  /** Situação do documento gerado: em assinatura trava, assinado pede aditivo. */
  documento: 'enviado' | 'assinado' | null
}

const inputCls = 'w-full px-3 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm text-gray-900'
const fmtMes = (iso: string) => {
  const [y, m] = iso.slice(0, 10).split('-')
  return `${m}/${y}`
}
const fmtData = (iso: string | null) => {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}
const paraMascara = (n: number | null | undefined) =>
  n && n > 0 ? n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''

export function SegurosSecao(props: Props) {
  const [aberto, setAberto] = useState(false)
  const temFianca = props.garantiaTipo === 'seguro_fianca' || props.fianca.valor > 0
  const temIncendio = (props.incendio.valor ?? 0) > 0

  return (
    <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h2 className="text-sm font-semibold text-gray-700 flex items-center gap-2">
          <ShieldCheck size={15} className="text-violet-600" /> Seguros do contrato
        </h2>
        <button
          type="button"
          onClick={() => setAberto(true)}
          disabled={props.documento === 'enviado'}
          title={props.documento === 'enviado' ? 'Contrato em assinatura: cancele o processo para editar' : undefined}
          className="flex items-center gap-1.5 text-sm text-violet-700 hover:text-violet-800 border border-violet-200 hover:border-violet-400 hover:bg-violet-50 disabled:opacity-50 disabled:cursor-not-allowed px-3 py-1.5 rounded-xl transition-colors"
        >
          {props.documento === 'enviado' ? <Lock size={13} /> : <Pencil size={13} />} Editar seguros
        </button>
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        <div className="rounded-xl border border-gray-100 p-3">
          <p className="text-xs text-gray-400 flex items-center gap-1 mb-1"><ShieldCheck size={11} /> SEGURO FIANÇA</p>
          {temFianca ? (
            <>
              <p className="text-sm font-semibold text-gray-900">
                {props.fianca.valor > 0 ? `${formatarBRL(props.fianca.valor)}/mês` : 'Não cobrado nas parcelas'}
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                {props.fianca.seguradora || 'Seguradora não informada'}
                {props.fianca.apolice ? ` · apólice ${props.fianca.apolice}` : ''}
              </p>
            </>
          ) : <p className="text-sm text-gray-500">Sem seguro fiança</p>}
        </div>
        <div className="rounded-xl border border-gray-100 p-3">
          <p className="text-xs text-gray-400 flex items-center gap-1 mb-1"><Flame size={11} /> SEGURO INCÊNDIO</p>
          {temIncendio ? (
            <>
              <p className="text-sm font-semibold text-gray-900">{formatarBRL(props.incendio.valor)}/ano</p>
              <p className="text-xs text-gray-500 mt-0.5">Contratado em {fmtData(props.incendio.data)}</p>
            </>
          ) : <p className="text-sm text-gray-500">Não incluído no contrato</p>}
        </div>
      </div>

      {props.documento === 'enviado' && (
        <p className="text-xs text-amber-700 mt-3 flex items-start gap-1.5">
          <Lock size={12} className="mt-0.5 shrink-0" />
          O contrato está em assinatura. Para mudar os seguros, cancele o processo de assinatura e gere de novo.
        </p>
      )}

      {aberto && <ModalSeguros {...props} onFechar={() => setAberto(false)} />}
    </section>
  )
}

function ModalSeguros(props: Props & { onFechar: () => void }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [erro, setErro] = useState('')
  const [feito, setFeito] = useState<ResultadoSeguros | null>(null)

  const [cobraFianca, setCobraFianca] = useState(props.fianca.valor > 0 || props.garantiaTipo === 'seguro_fianca')
  const [valorFianca, setValorFianca] = useState(paraMascara(props.fianca.valor))
  const [seguradora, setSeguradora] = useState(props.fianca.seguradora ?? '')
  const [apolice, setApolice] = useState(props.fianca.apolice ?? '')
  const primeiraAberta = props.parcelasAbertas[0]?.numero ?? null
  const [aPartir, setAPartir] = useState<number | null>(primeiraAberta)

  const [temIncendio, setTemIncendio] = useState((props.incendio.valor ?? 0) > 0)
  const [valorIncendio, setValorIncendio] = useState(paraMascara(props.incendio.valor))
  const [dataIncendio, setDataIncendio] = useState(props.incendio.data?.slice(0, 10) ?? '')
  const [motivo, setMotivo] = useState('')

  const novoFianca = cobraFianca ? parseMoney(valorFianca) : 0

  // Prévia honesta: quantas parcelas mudam e quantas ficam como estão.
  const previa = useMemo(() => {
    const alvo = props.parcelasAbertas.filter(p => aPartir != null && p.numero >= aPartir)
    const mudam = alvo.filter(p => !p.seguro_pago && p.valor_seguro !== novoFianca)
    const presas = alvo.filter(p => p.seguro_pago && p.valor_seguro !== novoFianca)
    return { mudam: mudam.length, presas: presas.length }
  }, [props.parcelasAbertas, aPartir, novoFianca])

  const salvar = () => {
    setErro('')
    if (cobraFianca && novoFianca <= 0) { setErro('Informe o valor mensal do seguro fiança, ou desmarque a cobrança.'); return }
    const anual = temIncendio ? parseMoney(valorIncendio) : 0
    if (temIncendio && anual <= 0) { setErro('Informe o valor anual do seguro incêndio, ou desmarque.'); return }
    startTransition(async () => {
      const r = await atualizarSegurosContrato(props.contratoId, {
        fianca: { valor_mensal: novoFianca, seguradora, apolice, a_partir_da_parcela: aPartir },
        incendio: { valor_anual: temIncendio ? anual : null, data_contratacao: temIncendio ? (dataIncendio || null) : null },
        motivo,
      })
      if (r.error) { setErro(r.error); return }
      router.refresh()
      if (r.documentoAssinado || r.documentoAtualizado === false || (r.parcelasMantidas ?? 0) > 0) setFeito(r)
      else props.onFechar()
    })
  }

  if (feito) {
    return (
      <Moldura titulo="Seguros atualizados" codigo={props.contratoCodigo} onFechar={props.onFechar}>
        <div className="space-y-3 text-sm text-gray-700">
          <p>{feito.parcelasAtualizadas ?? 0} parcela(s) em aberto receberam o valor novo.</p>
          {(feito.parcelasMantidas ?? 0) > 0 && (
            <p className="text-amber-700">
              {feito.parcelasMantidas} parcela(s) ficaram como estavam: já pagas, isentas, renegociadas ou com o seguro já repassado à seguradora.
            </p>
          )}
          {feito.documentoAtualizado === false && (
            <p className="text-amber-700">
              Os seguros foram salvos, mas a cláusula de seguro incêndio do contrato não foi trocada. Abra <strong>Gerar contrato</strong> e escolha a opção de seguro incêndio.
            </p>
          )}
          {feito.documentoAssinado && (
            <p className="text-amber-700">
              O contrato já foi assinado e o texto assinado não muda. Registre a alteração por <strong>termo aditivo</strong>, na seção Aditivos desta página.
            </p>
          )}
          <button type="button" onClick={props.onFechar} className="w-full bg-violet-600 hover:bg-violet-700 text-white font-semibold py-2 rounded-xl text-sm">Entendi</button>
        </div>
      </Moldura>
    )
  }

  return (
    <Moldura titulo="Editar seguros" codigo={props.contratoCodigo} onFechar={() => !isPending && props.onFechar()}>
      <div className="space-y-5">
        {/* ── Fiança ── */}
        <fieldset className="space-y-3">
          <legend className="text-xs font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-1.5 mb-1">
            <ShieldCheck size={12} /> Seguro fiança
          </legend>
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={cobraFianca} onChange={e => setCobraFianca(e.target.checked)} className="accent-violet-600" />
            Cobrar o seguro fiança nas parcelas
          </label>
          {cobraFianca && (
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Valor mensal</label>
              <InputMoeda value={valorFianca} onChange={setValorFianca} className={inputCls} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Seguradora</label>
              <input value={seguradora} onChange={e => setSeguradora(e.target.value)} maxLength={120} className={inputCls} />
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Nº da apólice</label>
              <input value={apolice} onChange={e => setApolice(e.target.value)} maxLength={60} className={inputCls} />
            </div>
          </div>
          {novoFianca !== props.fianca.valor && (
            props.parcelasAbertas.length > 0 ? (
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Aplicar a partir da parcela</label>
                <select value={aPartir ?? ''} onChange={e => setAPartir(Number(e.target.value))} className={inputCls}>
                  {props.parcelasAbertas.map(p => (
                    <option key={p.numero} value={p.numero}>#{p.numero} · {fmtMes(p.mes_referencia)}</option>
                  ))}
                </select>
                <p className="text-xs text-gray-500 mt-1">
                  {previa.mudam} parcela(s) em aberto passam a {formatarBRL(novoFianca)} de seguro.
                  {previa.presas > 0 && ` ${previa.presas} com o seguro já repassado ficam como estão.`}
                  {' '}Parcelas pagas não mudam. Comissão e repasse não mudam: o seguro não entra nessa conta.
                </p>
              </div>
            ) : (
              <p className="text-xs text-gray-500">Não há parcela em aberto: muda só o valor de referência do contrato.</p>
            )
          )}
        </fieldset>

        {/* ── Incêndio ── */}
        <fieldset className="space-y-3 pt-4 border-t border-gray-100">
          <legend className="text-xs font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-1.5 mb-1">
            <Flame size={12} /> Seguro incêndio
          </legend>
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={temIncendio} onChange={e => setTemIncendio(e.target.checked)} className="accent-violet-600" />
            O contrato tem seguro incêndio
          </label>
          {temIncendio && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Valor anual</label>
                <InputMoeda value={valorIncendio} onChange={setValorIncendio} className={inputCls} />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Contratado em</label>
                <input type="date" value={dataIncendio} onChange={e => setDataIncendio(e.target.value)} className={inputCls} />
              </div>
            </div>
          )}
          <p className="text-xs text-gray-500">
            {temIncendio
              ? 'A data de contratação marca o aviso de renovação anual. O valor sai no contrato gerado.'
              : 'Sem seguro incêndio, a cláusula sai do contrato ainda não assinado.'}
          </p>
        </fieldset>

        <div className="pt-4 border-t border-gray-100">
          <label className="text-xs font-medium text-gray-600 block mb-1">Motivo (opcional, vai para o histórico)</label>
          <input value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={300} placeholder="Ex.: valor negociado com a seguradora" className={inputCls} />
        </div>

        {props.documento === 'assinado' && (
          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-lg p-2.5">
            Contrato já assinado: a cobrança muda, mas o texto assinado não. Depois de salvar, registre a alteração por termo aditivo.
          </p>
        )}

        {erro && (
          <p className="text-sm text-red-600 flex items-start gap-1.5"><AlertCircle size={14} className="mt-0.5 shrink-0" /> {erro}</p>
        )}

        <div className="flex gap-2">
          <button type="button" onClick={props.onFechar} disabled={isPending} className="flex-1 border border-gray-200 text-gray-700 font-semibold py-2 rounded-xl text-sm hover:bg-gray-50">
            Cancelar
          </button>
          <button type="button" onClick={salvar} disabled={isPending} className="flex-1 bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white font-semibold py-2 rounded-xl text-sm flex items-center justify-center gap-2">
            {isPending && <Loader2 size={14} className="animate-spin" />} Salvar seguros
          </button>
        </div>
      </div>
    </Moldura>
  )
}

function Moldura({ titulo, codigo, onFechar, children }: { titulo: string; codigo: string; onFechar: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onFechar}>
      <div className="bg-white rounded-2xl shadow-xl p-5 max-w-lg w-full max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className="font-bold text-gray-900">{titulo}</h3>
            <p className="text-xs text-gray-500 font-mono">{codigo}</p>
          </div>
          <button type="button" onClick={onFechar} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}
