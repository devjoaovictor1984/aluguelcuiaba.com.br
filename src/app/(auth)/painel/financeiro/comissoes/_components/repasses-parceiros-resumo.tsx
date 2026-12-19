import Link from 'next/link'
import { HandCoins } from 'lucide-react'
import { formatarBRL, formatarData } from '@/lib/formatters'
import { emReais, SITUACAO_REPASSE, type RepasseCalculado } from '@/lib/contratos/intervenientes'

/**
 * Parte da comissão de intermediação que é dos parceiros.
 *
 * Fica à parte do total de comissão da tela, que continua bruto: somar ou
 * abater aqui contaria o mesmo dinheiro duas vezes. Mostra a situação de
 * hoje, sem filtro de período, porque repasse parado de outro mês ainda é
 * dívida.
 */
export interface RepasseParceiroView extends RepasseCalculado {
  nome: string
  contratoId: string
  contratoCodigo: string
  prazo: string | null
}

export function RepassesParceirosResumo({ linhas }: { linhas: RepasseParceiroView[] }) {
  if (linhas.length === 0) return null
  const soma = (k: 'disponivelCentavos' | 'saldoCentavos' | 'repassadoCentavos') => formatarBRL(emReais(linhas.reduce((s, l) => s + l[k], 0)))
  return (
    <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 mb-5">
      <h2 className="text-sm font-semibold text-gray-900 flex items-center gap-1.5"><HandCoins size={15} className="text-violet-600" /> Repasses a parceiros</h2>
      <p className="text-xs text-gray-500 mb-3">
        Disponível agora: <strong className="text-gray-800">{soma('disponivelCentavos')}</strong> · A repassar no total: {soma('saldoCentavos')} · Já repassado: {soma('repassadoCentavos')}.
        {' '}Todos os períodos; a comissão total acima não desconta estes valores.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs min-w-[640px]">
          <thead className="text-left text-gray-500">
            <tr>
              <th className="py-1.5 pr-3 font-medium">Parceiro</th><th className="py-1.5 pr-3 font-medium">Contrato</th>
              <th className="py-1.5 pr-3 font-medium">Situação</th><th className="py-1.5 pr-3 font-medium text-right">Previsto</th>
              <th className="py-1.5 pr-3 font-medium text-right">Disponível</th><th className="py-1.5 pr-3 font-medium text-right">Repassado</th>
              <th className="py-1.5 font-medium text-right">Repassar até</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50 text-gray-800 tabular-nums">
            {linhas.map(l => (
              <tr key={l.id}>
                <td className="py-2 pr-3 font-medium">{l.nome}</td>
                <td className="py-2 pr-3"><Link href={`/painel/contratos/${l.contratoId}#repasses`} className="text-violet-700 hover:underline">{l.contratoCodigo}</Link></td>
                <td className="py-2 pr-3"><span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${SITUACAO_REPASSE[l.situacao].cls}`}>{SITUACAO_REPASSE[l.situacao].label}</span></td>
                <td className="py-2 pr-3 text-right">{formatarBRL(emReais(l.previstoCentavos))}</td>
                <td className="py-2 pr-3 text-right font-semibold">{formatarBRL(emReais(l.disponivelCentavos))}</td>
                <td className="py-2 pr-3 text-right">{formatarBRL(emReais(l.repassadoCentavos))}</td>
                <td className="py-2 text-right">{l.disponivelCentavos > 0 && l.prazo ? formatarData(l.prazo) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
