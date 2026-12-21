'use client'

import { useState } from 'react'
import { List, Map as MapIcon } from 'lucide-react'

interface Props {
  /** O mapa. Só monta quando a aba Mapa é aberta (o Leaflet não aguenta container escondido). */
  mapa: React.ReactNode
  /** A lista de imóveis: é o que abre primeiro. */
  children: React.ReactNode
  total: number
}

/**
 * Celular: conteúdo primeiro. A lista abre direto e o mapa fica a um toque,
 * num controle segmentado como o do iOS. No desktop o mapa segue no topo da
 * página (ver page.tsx) e este controle some.
 */
export function VistaHome({ mapa, children, total }: Props) {
  const [vista, setVista] = useState<'lista' | 'mapa'>('lista')

  return (
    <>
      <div className="md:hidden px-4 pt-1 pb-3">
        <div role="tablist" aria-label="Como ver os imóveis" className="grid grid-cols-2 p-1 rounded-xl bg-gray-100">
          {([
            { id: 'lista', label: 'Lista', Icon: List },
            { id: 'mapa', label: 'Mapa', Icon: MapIcon },
          ] as const).map(({ id, label, Icon }) => {
            const ativo = vista === id
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={ativo}
                onClick={() => setVista(id)}
                className={`flex items-center justify-center gap-1.5 h-9 rounded-lg text-sm font-semibold transition-all ${
                  ativo ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 active:bg-gray-200/60'
                }`}
              >
                <Icon size={15} /> {label}
              </button>
            )
          })}
        </div>
      </div>

      {vista === 'mapa' && (
        <div className="md:hidden">
          {mapa}
          <div className="px-4 pt-3">
            <button
              type="button"
              onClick={() => setVista('lista')}
              className="w-full h-11 rounded-xl bg-gray-900 text-white text-sm font-semibold active:scale-[0.99] transition-transform"
            >
              Ver {total} imóve{total === 1 ? 'l' : 'is'} em lista
            </button>
          </div>
        </div>
      )}

      <div className={vista === 'mapa' ? 'hidden md:block' : ''}>{children}</div>
    </>
  )
}
