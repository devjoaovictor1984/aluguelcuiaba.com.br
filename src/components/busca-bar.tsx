'use client'

import { FormEvent, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Search, X } from 'lucide-react'

interface Props {
  inicial?: string
  /** Celular: campo cinza no estilo iOS, 44px, busca pela tecla do teclado. */
  compacto?: boolean
}

export function BuscaBar({ inicial = '', compacto = false }: Props) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [valor, setValor] = useState(inicial)

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    const params = new URLSearchParams(searchParams.toString())
    const q = valor.trim()
    if (q) {
      params.set('busca', q)
    } else {
      params.delete('busca')
    }
    // Limpa filtros que o parser vai redefinir, evitando "duplo filtro"
    params.delete('tipo')
    params.delete('bairro')
    params.delete('quartos')
    params.delete('bbox')
    router.push(`/?${params.toString()}`)
  }

  const limpar = () => {
    setValor('')
    const params = new URLSearchParams(searchParams.toString())
    params.delete('busca')
    router.push(`/?${params.toString()}`)
  }

  return (
    <form onSubmit={handleSubmit} role="search" className={`relative w-full ${compacto ? 'flex-1 min-w-0' : 'max-w-xl'}`}>
      <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
      <input
        type="search"
        enterKeyHint="search"
        aria-label="Buscar imóveis"
        value={valor}
        onChange={e => setValor(e.target.value)}
        placeholder={compacto ? 'Buscar: 2 quartos no Araés' : 'Ex: apartamento 2 quartos no centro'}
        className={compacto
          ? 'w-full h-11 pl-10 pr-10 rounded-full bg-gray-100 border border-transparent focus:bg-white focus:border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-400 text-[16px] text-gray-900 placeholder:text-gray-500 [&::-webkit-search-cancel-button]:hidden'
          : 'w-full pl-10 pr-20 py-2.5 rounded-full bg-white border border-gray-200 focus:outline-none focus:ring-2 focus:ring-violet-400 focus:border-transparent text-sm text-gray-900 placeholder:text-gray-400 shadow-sm [&::-webkit-search-cancel-button]:hidden'}
      />
      {valor && (
        <button
          type="button"
          onClick={limpar}
          aria-label="Limpar busca"
          className={`tap-tight absolute ${compacto ? 'right-3' : 'right-20'} top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600`}
        >
          <X size={14} />
        </button>
      )}
      <button
        type="submit"
        hidden={compacto}
        className="absolute right-1 top-1/2 -translate-y-1/2 bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold px-3.5 py-1.5 rounded-full transition-colors"
      >
        Buscar
      </button>
    </form>
  )
}
