import { Suspense } from 'react'
import type { Metadata } from 'next'
import { Navbar } from '@/components/navbar'
import { Footer } from '@/components/footer'
import { ImoveisLista } from '@/components/imoveis-lista'
import { FiltrosSidebar } from '@/components/filtros-sidebar'
import { FiltrosMobileDrawer } from '@/components/filtros-mobile'
import { BannerSidebar } from '@/components/banner-sidebar'
import { MapaImoveisWrapper } from '@/components/mapa-imoveis-wrapper'
import { BuscaBar } from '@/components/busca-bar'
import { getBairros, getImoveis, getBannersSidebar, getImoveisParaMapa } from '@/lib/supabase/queries'
import { parseBusca } from '@/lib/parse-busca'
import Link from 'next/link'
import { SlidersHorizontal, User } from 'lucide-react'
import { VistaHome } from '@/components/home/vista-home'
import { AtalhosTipo } from '@/components/home/atalhos-tipo'
import type { FiltrosBusca, Imovel, TipoImovel, TipoUsuario, OrdenarPor } from '@/types'

interface Props {
  searchParams: Promise<Record<string, string | undefined>>
}

// Canonical aponta sempre pra raiz — filtros (?tipo=apartamento, ?bbox=...)
// não devem virar URLs canônicas separadas, pra não diluir signal.
export const metadata: Metadata = {
  alternates: { canonical: '/' },
}

export default async function Home({ searchParams }: Props) {
  const p = await searchParams

  // bbox=minLng,minLat,maxLng,maxLat — vem do mapa ao mover/dar zoom
  const bbox = p.bbox?.split(',').map(Number)
  const bboxValido = bbox?.length === 4 && bbox.every(n => Number.isFinite(n))
    ? bbox as [number, number, number, number]
    : undefined

  // Carrega bairros primeiro porque o parser precisa deles
  const { data: bairrosData } = await getBairros()
  const bairros = bairrosData ?? []

  // Busca inteligente — parser extrai tipo/bairro/quartos da frase
  const buscaInteligente = p.busca ? parseBusca(p.busca, bairros) : {}

  const filtros: FiltrosBusca = {
    tipo: (p.tipo as TipoImovel | undefined) ?? buscaInteligente.tipo,
    preco_min: p.preco_min ? Number(p.preco_min) : undefined,
    preco_max: p.preco_max ? Number(p.preco_max) : undefined,
    quartos_min: p.quartos ? Number(p.quartos) : buscaInteligente.quartos_min,
    taxa_condo_min: p.condo_min ? Number(p.condo_min) : undefined,
    taxa_condo_max: p.condo_max ? Number(p.condo_max) : undefined,
    iptu_min: p.iptu_min ? Number(p.iptu_min) : undefined,
    iptu_max: p.iptu_max ? Number(p.iptu_max) : undefined,
    tipo_anunciante: p.anunciante as TipoUsuario | undefined,
    bairro_slug: p.bairro ?? buscaInteligente.bairro_slug,
    ordenar: p.ordenar as OrdenarPor | undefined,
    bbox: bboxValido,
    aceita_pets: buscaInteligente.aceita_pets,
    mobiliado: buscaInteligente.mobiliado,
    q: buscaInteligente.q,
  }

  // Filtros que vão para o mapa (sem bbox — o mapa busca todos da região)
  const filtrosMapa: FiltrosBusca = { ...filtros, bbox: undefined }

  const [{ data: imoveis, count }, { data: banners }, { data: pinsMapa }] = await Promise.all([
    getImoveis(filtros, 1, 24),
    getBannersSidebar(),
    getImoveisParaMapa(filtrosMapa),
  ])

  // Centro focal do mapa: bairro selecionado (do filtro ou da busca)
  const bairroSelecionado = filtros.bairro_slug
    ? bairros.find(b => b.slug === filtros.bairro_slug)
    : null
  const focusCenter = bairroSelecionado?.lat != null && bairroSelecionado?.lng != null
    ? { lat: bairroSelecionado.lat, lng: bairroSelecionado.lng, zoom: 15 }
    : null

  // Desktop: mapa hero centrado em Cuiabá com aproximação um pouco maior
  // quando nenhum bairro está selecionado. (Mobile mantém o fit-to-pins.)
  const focusCenterDesktop = focusCenter ?? { lat: -15.5989, lng: -56.0949, zoom: 13 }

  const total = count ?? 0
  const pins = (pinsMapa ?? []) as unknown as Parameters<typeof MapaImoveisWrapper>[0]['imoveis']
  const temMapa = pins.length > 0 || !!focusCenter
  const semLocalizacao = count != null && (pinsMapa?.length ?? 0) < count ? count - (pinsMapa?.length ?? 0) : 0

  const lista = imoveis && imoveis.length > 0 ? (
    <ImoveisLista
      key={JSON.stringify(filtros)}
      initialItems={imoveis as Imovel[]}
      total={count ?? imoveis.length}
      filtros={filtros}
    />
  ) : (
    <div className="text-center py-16 px-6 rounded-3xl bg-gray-50">
      <SlidersHorizontal size={28} className="mx-auto mb-3 text-gray-300" />
      <p className="text-base font-semibold text-gray-800">Nenhum imóvel com esses filtros</p>
      <p className="mt-1 text-sm text-gray-500">Tire algum filtro ou veja tudo o que está disponível.</p>
      <Link href="/" className="inline-flex items-center justify-center mt-5 h-11 px-6 rounded-full bg-gray-900 text-white text-sm font-semibold">
        Ver todos os imóveis
      </Link>
    </div>
  )

  return (
    <>
      <Navbar />

      {/* CELULAR: marca discreta no topo, respeitando o recorte da tela do iPhone. */}
      <header className="md:hidden flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),14px)] pb-1">
        <Link href="/" className="text-[17px] font-extrabold tracking-tight" aria-label="AluguelCuiabá, início">
          <span className="text-violet-700">Aluguel</span><span className="text-orange-500">Cuiabá</span>
        </Link>
        <Link href="/painel" aria-label="Minha conta" className="w-11 h-11 -mr-2 flex items-center justify-center rounded-full text-gray-600 active:bg-gray-100">
          <User size={21} />
        </Link>
      </header>

      {/* Título grande (iOS "large title") e a promessa em uma linha. */}
      <section className="max-w-[1800px] mx-auto px-4 lg:px-6 pt-1 md:pt-8 pb-3 md:pb-5">
        <h1 className="text-[28px] leading-[1.1] md:text-[40px] font-bold tracking-tight text-gray-900">
          Imóveis para alugar em Cuiabá
        </h1>
        <p className="mt-1.5 text-[15px] md:text-base text-gray-500">
          {total} {total === 1 ? 'imóvel' : 'imóveis'} · fale direto com o anunciante<span className="hidden sm:inline"> pelo WhatsApp</span>
        </p>
      </section>

      {/* CELULAR: busca e filtros sempre à mão, grudados no topo ao rolar. */}
      <div className="md:hidden sticky top-0 z-30 bg-white/85 backdrop-blur-xl border-b border-gray-100/80">
        <div className="flex items-center gap-2 px-4 py-2">
          <BuscaBar inicial={p.busca ?? ''} compacto />
          <FiltrosMobileDrawer count={total} bairros={bairros} compacto />
        </div>
      </div>

      <div className="max-w-[1800px] mx-auto px-4 lg:px-6 pt-3 pb-4 md:pb-6">
        <AtalhosTipo />
      </div>

      {/* DESKTOP: mapa no topo, mais baixo que antes, para os imóveis
          aparecerem sem rolar. O MapaImoveisWrapper só monta o Leaflet quando
          o container está visível (no celular, hidden: nunca monta). */}
      {temMapa && (
        <section className="hidden md:block max-w-[1800px] mx-auto px-6">
          <div className="rounded-3xl overflow-hidden ring-1 ring-black/5">
            <MapaImoveisWrapper
              key={`desktop-${filtros.bairro_slug ?? 'todos'}`}
              imoveis={pins}
              focusCenter={focusCenterDesktop}
              containerClassName="h-[clamp(320px,42vh,480px)] w-full relative z-0"
            />
          </div>
          <div className="flex items-center justify-between mt-2 text-xs text-gray-400">
            <span>Arraste e dê zoom no mapa para ver só os imóveis da área.</span>
            {semLocalizacao > 0 && <span>{semLocalizacao} sem localização aparecem só na lista</span>}
          </div>
        </section>
      )}

      {/* CELULAR: lista primeiro, mapa a um toque. */}
      <VistaHome
        total={total}
        mapa={temMapa ? (
          <MapaImoveisWrapper
            key={`mobile-${filtros.bairro_slug ?? 'todos'}`}
            imoveis={pins}
            focusCenter={focusCenter}
            containerClassName="h-[62dvh] w-full relative z-0"
          />
        ) : (
          <p className="px-4 py-10 text-center text-sm text-gray-500">Nenhum imóvel com localização para mostrar no mapa.</p>
        )}
      >
        <div className="max-w-[1800px] mx-auto px-4 lg:px-6 py-2 md:py-8">
          <div className="flex gap-8 items-start">
            {/* Filtros fixos ao lado, só no desktop largo */}
            <aside className="hidden lg:block w-[260px] shrink-0 space-y-6 sticky top-28">
              <Suspense fallback={<SidebarSkeleton />}>
                <FiltrosSidebar bairros={bairros} />
              </Suspense>
              {banners && banners.length > 0 && <BannerSidebar banners={banners} />}
            </aside>

            <div className="flex-1 min-w-0">
              <div className="hidden md:flex items-center justify-between mb-5 gap-3">
                <p className="text-sm text-gray-500">
                  <span className="font-semibold text-gray-900">{total}</span> {total === 1 ? 'imóvel' : 'imóveis'}
                </p>
                <FiltrosMobileDrawer count={total} bairros={bairros} />
              </div>

              {lista}

              {!Object.values(filtros).some(Boolean) && (
                <div className="mt-14 rounded-3xl bg-gray-50 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <p className="text-lg font-bold text-gray-900">Tem um imóvel para alugar?</p>
                    <p className="text-sm text-gray-500 mt-1">Anuncie grátis e receba os contatos direto no seu WhatsApp.</p>
                  </div>
                  <Link
                    href="/painel/anuncios/novo"
                    className="shrink-0 inline-flex items-center justify-center h-11 px-6 rounded-full bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold transition-colors"
                  >
                    Anunciar grátis
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </VistaHome>

      <Footer />
    </>
  )
}

function SidebarSkeleton() {
  return (
    <div className="bg-white rounded-xl border border-gray-200 px-4 py-4 space-y-4">
      {[...Array(5)].map((_, i) => (
        <div key={i} className="space-y-2">
          <div className="h-3 bg-gray-100 rounded w-24 animate-pulse" />
          <div className="h-8 bg-gray-100 rounded animate-pulse" />
        </div>
      ))}
    </div>
  )
}
