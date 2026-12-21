import Image from 'next/image'
import Link from 'next/link'
import { MapPin, BedDouble, Bath, Car, Ruler } from 'lucide-react'
import { gerarLinkWhatsApp, gerarMensagemWhatsApp, buildImovelUrl, labelComodo } from '@/lib/utils'
import { PrecoImovel } from '@/components/preco-imovel'
import { BotaoFavorito } from '@/components/botao-favorito'
import { GarantiasIcones } from '@/components/garantias-imovel'
import { InclusosLinha } from '@/components/inclusos-imovel'
import type { Imovel } from '@/types'

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://aluguelcuiaba.com.br'

interface Props {
  imovel: Imovel
}

const DIAS_NOVO = 7
/** Publicado nos últimos dias: ganha o selo "Novo" no lugar do "há N meses". */
function ehNovo(criadoEm: string): boolean {
  return Date.now() - new Date(criadoEm).getTime() < DIAS_NOVO * 86400000
}

/**
 * Card do imóvel. A foto vende, o preço decide, o WhatsApp fecha: é a ordem
 * de leitura. O resto (inclusos, garantias, medidas) fica em uma linha cinza
 * cada, sem disputar atenção. O card inteiro é tocável; o WhatsApp é a única
 * ação à parte, e some quando o imóvel já está alugado.
 */
export function ImovelCard({ imovel }: Props) {
  const url = buildImovelUrl(imovel)
  const fotoUrl = imovel.fotos?.find(f => f.principal)?.url || imovel.fotos?.[0]?.url
  // A mensagem leva o link do anúncio: quem recebe sabe na hora de qual imóvel se trata.
  const linkWpp = gerarLinkWhatsApp(
    imovel.whatsapp,
    gerarMensagemWhatsApp(imovel.titulo, imovel.bairro?.nome, {
      preco: imovel.preco,
      link: `${APP_URL}${url}`,
    })
  )
  const alugado = imovel.status === 'alugado'
  const novo = !alugado && ehNovo(imovel.created_at)

  const medidas = [
    imovel.quartos > 0 && { Icon: BedDouble, txt: `${imovel.quartos}${labelComodo(imovel.tipo, imovel.quartos, true)}`, label: 'quartos' },
    imovel.banheiros > 0 && { Icon: Bath, txt: `${imovel.banheiros}bh`, label: 'banheiros' },
    imovel.vagas > 0 && { Icon: Car, txt: `${imovel.vagas}vg`, label: 'vagas' },
    imovel.area_m2 && { Icon: Ruler, txt: `${imovel.area_m2}m²`, label: 'área' },
  ].filter(Boolean) as { Icon: typeof BedDouble; txt: string; label: string }[]

  return (
    <article className="group relative flex flex-col">
      {/* Foto */}
      <div className="relative aspect-[4/3] rounded-2xl overflow-hidden bg-gray-100 ring-1 ring-black/5">
        <Link href={url} className="absolute inset-0 block" aria-label={imovel.titulo}>
          {fotoUrl ? (
            <Image
              src={fotoUrl}
              alt={imovel.titulo}
              fill
              className={`object-cover transition-transform duration-500 group-hover:scale-[1.03] ${alugado ? 'grayscale-[60%]' : ''}`}
              sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, (max-width: 1536px) 25vw, 20vw"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-gray-400">Sem foto</div>
          )}
        </Link>

        <div className="absolute top-2.5 left-2.5 flex gap-1.5 pointer-events-none z-10">
          {alugado ? (
            <span className="bg-gray-900/85 text-white text-xs font-semibold px-2.5 py-1 rounded-full backdrop-blur-sm">Alugado</span>
          ) : (
            <>
              {imovel.destaque && <span className="bg-orange-500 text-white text-xs font-semibold px-2.5 py-1 rounded-full">Destaque</span>}
              {novo && <span className="bg-violet-600 text-white text-xs font-semibold px-2.5 py-1 rounded-full">Novo</span>}
              <span className="bg-white/90 text-gray-800 text-xs font-medium px-2.5 py-1 rounded-full capitalize backdrop-blur-sm">{imovel.tipo}</span>
            </>
          )}
        </div>

        <BotaoFavorito imovelId={imovel.id} />
      </div>

      {/* Informação */}
      <Link href={url} className="block pt-3 px-0.5">
        <PrecoImovel preco={imovel.preco} precoAntigo={imovel.preco_antigo} size="lg" perMes />
        <h3 className="mt-1.5 text-[15px] leading-snug font-semibold text-gray-900 line-clamp-1 group-hover:text-violet-700 transition-colors">
          {imovel.titulo}
        </h3>
        {imovel.bairro && (
          <p className="mt-0.5 flex items-center gap-1 text-sm text-gray-500 line-clamp-1">
            <MapPin size={13} className="shrink-0" />
            <span className="truncate">
              {imovel.bairro.nome}
              {imovel.condominio && ` · ${imovel.condominio.nome}`}
            </span>
          </p>
        )}
        {medidas.length > 0 && (
          <ul className="mt-2 flex items-center gap-3 text-[13px] text-gray-600">
            {medidas.map(({ Icon, txt, label }) => (
              <li key={label} className="flex items-center gap-1" aria-label={`${txt} ${label}`}>
                <Icon size={14} className="text-gray-400" /> {txt}
              </li>
            ))}
          </ul>
        )}
      </Link>

      <div className="px-0.5 mt-1.5 flex items-center gap-2 min-h-[18px]">
        <InclusosLinha imovel={imovel} />
        <GarantiasIcones imovel={imovel} />
      </div>

      {!alugado && imovel.whatsapp && (
        <a
          href={linkWpp}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 flex items-center justify-center gap-2 h-11 rounded-xl bg-green-600 hover:bg-green-700 active:scale-[0.99] text-white text-sm font-semibold transition-all"
        >
          <svg viewBox="0 0 24 24" fill="currentColor" className="w-[18px] h-[18px]" aria-hidden="true">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" />
            <path d="M12 0C5.373 0 0 5.373 0 12c0 2.025.507 3.936 1.395 5.617L0 24l6.545-1.371A11.945 11.945 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 22c-1.891 0-3.651-.498-5.178-1.367l-.371-.221-3.882.813.827-3.796-.242-.392A9.944 9.944 0 012 12C2 6.477 6.477 2 12 2s10 4.477 10 10-4.477 10-10 10z" />
          </svg>
          WhatsApp
        </a>
      )}
    </article>
  )
}
