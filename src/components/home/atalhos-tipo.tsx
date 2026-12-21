'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Building2, Home, BedSingle, Store, LandPlot, LayoutGrid } from 'lucide-react'

const TIPOS = [
  { valor: '', label: 'Todos', Icon: LayoutGrid },
  { valor: 'apartamento', label: 'Apartamento', Icon: Building2 },
  { valor: 'casa', label: 'Casa', Icon: Home },
  { valor: 'kitnet', label: 'Kitnet', Icon: BedSingle },
  { valor: 'comercial', label: 'Comercial', Icon: Store },
  { valor: 'terreno', label: 'Terreno', Icon: LandPlot },
] as const

/**
 * Um toque troca o tipo, sem abrir filtro. Mantém os outros filtros e tira o
 * recorte do mapa (bbox), que é de outra busca.
 */
export function AtalhosTipo() {
  const sp = useSearchParams()
  const atual = sp.get('tipo') ?? ''

  const href = (valor: string) => {
    const p = new URLSearchParams(sp.toString())
    p.delete('bbox')
    if (valor) p.set('tipo', valor)
    else p.delete('tipo')
    const s = p.toString()
    return s ? `/?${s}` : '/'
  }

  return (
    <nav aria-label="Tipo de imóvel" className="-mx-4 px-4 md:mx-0 md:px-0 overflow-x-auto scroll-hide">
      <ul className="flex gap-2 w-max">
        {TIPOS.map(({ valor, label, Icon }) => {
          const ativo = atual === valor
          return (
            <li key={label}>
              <Link
                href={href(valor)}
                scroll={false}
                aria-current={ativo ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 h-11 md:h-9 px-4 md:px-3.5 rounded-full text-sm font-medium border transition-colors active:scale-[0.97] ${
                  ativo
                    ? 'bg-gray-900 border-gray-900 text-white'
                    : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'
                }`}
              >
                <Icon size={15} strokeWidth={2} /> {label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
