'use client'

import { useState } from 'react'
import { SlidersHorizontal, X } from 'lucide-react'
import { FiltrosSidebar } from './filtros-sidebar'
import type { Bairro } from '@/types'

/** `compacto`: só o ícone, redondo, para ficar ao lado da busca no celular. */
export function FiltrosMobileDrawer({ count, bairros = [], compacto = false }: { count?: number; bairros?: Bairro[]; compacto?: boolean }) {
  const [open, setOpen] = useState(false)

  return (
    <>
      {compacto ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Filtros"
          className="lg:hidden shrink-0 w-11 h-11 flex items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 shadow-sm active:scale-95 transition-transform"
        >
          <SlidersHorizontal size={18} />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="lg:hidden flex items-center gap-1.5 border border-gray-200 rounded-lg px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 transition-colors"
        >
          <SlidersHorizontal size={14} />
          Filtros
        </button>
      )}

      {open && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black/40 z-40 lg:hidden"
            onClick={() => setOpen(false)}
          />

          {/* Bottom sheet */}
          <div className="fixed inset-x-0 bottom-0 z-50 lg:hidden rounded-t-2xl overflow-hidden flex flex-col max-h-[90dvh]">
            {/* Handle bar + close */}
            <div className="bg-white flex items-center justify-between px-4 py-3 border-b border-gray-100 shrink-0">
              <div className="flex items-center gap-1.5 font-bold text-gray-900 text-sm">
                <SlidersHorizontal size={15} className="text-violet-600" />
                Filtros
              </div>
              <button
                onClick={() => setOpen(false)}
                className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 transition-colors text-gray-500"
              >
                <X size={18} />
              </button>
            </div>

            {/* Sidebar content (scrollable) */}
            <div className="overflow-y-auto flex-1 bg-white">
              <FiltrosSidebar inDrawer onClose={() => setOpen(false)} bairros={bairros} />
            </div>
          </div>
        </>
      )}
    </>
  )
}
