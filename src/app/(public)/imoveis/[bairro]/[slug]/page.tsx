import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Navbar } from '@/components/navbar'
import { Footer } from '@/components/footer'
import { GaleriaFotos } from '@/components/galeria-fotos'
import { BarraAcoesImovel } from '@/components/barra-acoes-imovel'
import { ImovelCard } from '@/components/imovel-card'
import { getImovelPorId, getImoveisSimilares, getBannersSidebar } from '@/lib/supabase/queries'
import { BannerSidebar } from '@/components/banner-sidebar'
import { formatarPreco, gerarLinkWhatsApp, gerarMensagemWhatsApp, buildImovelUrl, labelComodo } from '@/lib/utils'
import { buildMetadata } from '@/lib/seo/metadata'
import { realEstateJsonLd, breadcrumbJsonLd } from '@/lib/seo/jsonld'
import { htmlParaTextoPlano, sanitizeHtmlContent } from '@/lib/seo/sanitize'
import { JsonLd } from '@/components/json-ld'
import { PrecoImovel } from '@/components/preco-imovel'
import { GarantiasChips } from '@/components/garantias-imovel'
import { InclusosChips } from '@/components/inclusos-imovel'
import {
  MapPin, BedDouble, Bath, Car, Maximize2,
  PawPrint, Sofa, ChevronRight, CalendarClock, Ban,
} from 'lucide-react'
import type { Imovel } from '@/types'
import { AvisarAlugado } from '@/components/avisar-alugado'
import { RegistrarView } from '@/components/registrar-view'
import { Imagem } from '@/components/imagem'

interface Props {
  params: Promise<{ bairro: string; slug: string }>
}

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://aluguelcuiaba.com.br'

// ISR: a página é servida do cache (edge) e regenerada no máx. a cada 60s.
// Visitante recebe a versão pronta na hora; mudanças aparecem em até ~1 min.
// Só funciona porque as queries usam o cliente público (sem cookie).
export const revalidate = 60

// Sem generateStaticParams, uma rota com param dinâmico é tratada como
// dinâmica (sem cache). Retornando [] não pré-geramos nada no build —
// cada imóvel é renderizado na 1ª visita e cacheado on-demand (ISR).
export async function generateStaticParams() {
  return []
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const { data } = await getImovelPorId(slug)
  if (!data) return {}
  const fotoUrl = data.fotos?.find((f: { principal: boolean }) => f.principal)?.url || data.fotos?.[0]?.url
  const descricao = `${data.tipo} para alugar em ${data.bairro?.nome ?? 'Cuiabá'} por ${formatarPreco(data.preco)}/mês.${data.descricao ? ' ' + htmlParaTextoPlano(data.descricao) : ''}`
  return buildMetadata({
    title: data.titulo,
    description: descricao,
    path: buildImovelUrl(data as Imovel),
    image: fotoUrl,
  })
}

function diasAte(data: string): number {
  return Math.ceil((new Date(data).getTime() - Date.now()) / 86_400_000)
}

export default async function ImovelPage({ params }: Props) {
  const { slug } = await params
  const { data: imovel } = await getImovelPorId(slug)
  if (!imovel) notFound()

  const [similares, { data: banners }] = await Promise.all([
    imovel.bairro_id
      ? getImoveisSimilares(imovel.bairro_id, imovel.id).then(r => r.data ?? [])
      : Promise.resolve([]),
    getBannersSidebar(),
  ])

  const tipoLabel: Record<string, string> = {
    apartamento: 'Apartamento', casa: 'Casa', kitnet: 'Kitnet/Studio',
    comercial: 'Comercial', terreno: 'Terreno',
  }

  const tipoAnunciante: Record<string, string> = {
    proprietario: 'Particular', corretor: 'Corretor', imobiliaria: 'Imobiliária',
  }

  const mapsUrl = `https://maps.google.com/?q=${encodeURIComponent(
    [imovel.endereco_resumido, imovel.bairro?.nome, 'Cuiabá', 'MT'].filter(Boolean).join(', ')
  )}`

  const pageUrl = `${APP_URL}${buildImovelUrl(imovel as Imovel)}`
  const partesDetalhes: string[] = []
  if (imovel.quartos > 0) partesDetalhes.push(`${imovel.quartos} ${labelComodo(imovel.tipo, imovel.quartos)}`)
  if (imovel.banheiros > 0) partesDetalhes.push(`${imovel.banheiros} banheiro${imovel.banheiros > 1 ? 's' : ''}`)
  if (imovel.vagas > 0) partesDetalhes.push(`${imovel.vagas} vaga${imovel.vagas > 1 ? 's' : ''}`)
  if (imovel.area_m2) partesDetalhes.push(`${imovel.area_m2}m²`)
  const linkWpp = gerarLinkWhatsApp(
    imovel.whatsapp,
    gerarMensagemWhatsApp(imovel.titulo, imovel.bairro?.nome, {
      preco: imovel.preco,
      partes: partesDetalhes,
      link: pageUrl,
    })
  )
  const msgCompartilhar = [
    `*${imovel.titulo}*`,
    '',
    `▸ Bairro: ${imovel.bairro?.nome ?? 'Cuiabá'}${imovel.bairro?.nome ? ', Cuiabá' : ''}`,
    `▸ Aluguel: ${formatarPreco(imovel.preco)}/mês`,
    partesDetalhes.length > 0 ? `▸ ${partesDetalhes.join(' · ')}` : '',
    '',
    'Encontrei no AluguelCuiabá:',
    pageUrl,
  ].filter(Boolean).join('\n')
  const linkCompartilhar = `https://wa.me/?text=${encodeURIComponent(msgCompartilhar)}`

  const diasExpira = diasAte(imovel.expira_em)

  return (
    <>
      <JsonLd data={[
        realEstateJsonLd({
          titulo: imovel.titulo,
          descricao: htmlParaTextoPlano(imovel.descricao ?? ''),
          url: pageUrl,
          fotos: (imovel.fotos ?? []).map((f: { url: string }) => f.url),
          tipo: imovel.tipo,
          quartos: imovel.quartos,
          banheiros: imovel.banheiros,
          areaM2: imovel.area_m2,
          aceitaPets: imovel.aceita_pets,
          bairro: imovel.bairro?.nome,
          endereco: imovel.endereco_resumido,
          lat: imovel.lat,
          lng: imovel.lng,
          preco: imovel.preco,
          status: imovel.status,
          criadoEm: imovel.created_at,
        }),
        breadcrumbJsonLd([
          { name: 'Imóveis', url: APP_URL },
          ...(imovel.bairro ? [{ name: imovel.bairro.nome, url: `${APP_URL}/bairros/${imovel.bairro.slug}` }] : []),
          { name: imovel.titulo, url: pageUrl },
        ]),
      ]} />
      <Navbar />

      {/* Imóvel alugado continua no ar por 30 dias, pra quem chega por link
          antigo ou busca. Sem a tarja, a pessoa lê o anúncio inteiro, manda
          mensagem e só então descobre. Na listagem o card já avisa; aqui
          não avisava nada. */}
      <div className={`relative max-w-5xl mx-auto lg:px-4 lg:pt-6 ${imovel.status === 'alugado' ? '[&_img]:grayscale-[60%]' : ''}`}>
        <div className="lg:rounded-3xl lg:overflow-hidden">
          <GaleriaFotos fotos={imovel.fotos ?? []} titulo={imovel.titulo} />
        </div>
        {imovel.status === 'alugado' && (
          <span className="absolute top-3 right-3 lg:top-9 lg:right-7 z-20 pointer-events-none inline-flex items-center gap-1.5 rounded-full bg-gray-900/85 backdrop-blur-sm text-white text-xs font-semibold px-3 py-1.5">
            <Ban size={13} aria-hidden /> Alugado
          </span>
        )}
      </div>

      <div className="max-w-5xl mx-auto px-4 pb-32 lg:pb-16">
        <div className="lg:grid lg:grid-cols-5 lg:gap-10 lg:mt-6">

          <article className="lg:col-span-3 min-w-0">

            <nav aria-label="Navegação" className="flex items-center gap-1 text-xs text-gray-400 mt-4 mb-4 flex-wrap">
              <Link href="/" className="hover:text-violet-600 transition-colors">Imóveis</Link>
              <ChevronRight size={12} />
              {imovel.bairro && (
                <>
                  <Link href={`/bairros/${imovel.bairro.slug}`} className="hover:text-violet-600 transition-colors">
                    {imovel.bairro.nome}
                  </Link>
                  <ChevronRight size={12} />
                </>
              )}
              <span className="text-gray-500 truncate max-w-[180px]">{imovel.titulo}</span>
            </nav>

            {imovel.status === 'alugado' && (
              <div className="mb-5 rounded-2xl bg-gray-100 px-4 py-3.5 text-sm text-gray-700">
                <p className="font-semibold text-gray-900">Este imóvel já foi alugado</p>
                <p className="mt-0.5">O anúncio fica no ar por alguns dias. Veja os disponíveis{imovel.bairro ? ` no ${imovel.bairro.nome}` : ''} logo abaixo.</p>
              </div>
            )}

            <header>
              <h1 className="text-[24px] sm:text-[28px] font-bold tracking-tight text-gray-900 leading-[1.15]">
                {imovel.titulo}
              </h1>

              <a
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-start gap-1.5 text-[15px] text-gray-500 hover:text-violet-600 mt-2 transition-colors"
              >
                <MapPin size={15} className="shrink-0 mt-[3px]" />
                <span>
                  {[imovel.bairro?.nome, imovel.condominio?.nome, imovel.endereco_resumido]
                    .filter(Boolean).join(' · ')}
                </span>
              </a>

              {/* No desktop o preço e os selos ficam na caixa ao lado; aqui só no celular. */}
              <div className="lg:hidden flex items-baseline gap-2 flex-wrap mt-4">
                <PrecoImovel
                  preco={imovel.preco}
                  precoAntigo={imovel.preco_antigo}
                  size="xl"
                  perMes
                  badgePosition="inline"
                />
                {imovel.taxa_condominio && (
                  <span className="text-xs text-gray-400">
                    + {formatarPreco(imovel.taxa_condominio)} cond.
                  </span>
                )}
              </div>

              {/* Logo abaixo do preço: quem procura decide a visita por aqui.
                  Primeiro o que já está dentro do valor, depois o que vai
                  precisar apresentar pra alugar. */}
              <InclusosChips imovel={imovel} className="mt-3 lg:hidden" />
              <GarantiasChips imovel={imovel} className="mt-1.5 lg:hidden" />
            </header>

            {/* Os números que decidem, lado a lado, como as especificações de um iPhone. */}
            <dl className="grid grid-cols-4 mt-6 rounded-2xl bg-gray-50 divide-x divide-gray-200/70 py-3.5">
              <Fato icon={<BedDouble size={20} />} valor={imovel.quartos} rotulo={imovel.tipo === 'comercial' ? (imovel.quartos === 1 ? 'sala' : 'salas') : imovel.quartos === 1 ? 'quarto' : 'quartos'} />
              <Fato icon={<Bath size={20} />} valor={imovel.banheiros} rotulo={imovel.banheiros === 1 ? 'banheiro' : 'banheiros'} />
              <Fato icon={<Car size={20} />} valor={imovel.vagas} rotulo={imovel.vagas === 1 ? 'vaga' : 'vagas'} />
              <Fato icon={<Maximize2 size={20} />} valor={imovel.area_m2 ?? 0} rotulo="m²" />
            </dl>

            {(imovel.aceita_pets || imovel.mobiliado || imovel.semimobiliado) && (
              <div className="flex gap-2 mt-3 flex-wrap">
                {imovel.aceita_pets && (
                  <Badge color="green" icon={<PawPrint size={12} />} label="Aceita pets" />
                )}
                {imovel.mobiliado && (
                  <Badge color="violet" icon={<Sofa size={12} />} label="Mobiliado" />
                )}
                {imovel.semimobiliado && !imovel.mobiliado && (
                  <Badge color="violet" icon={<Sofa size={12} />} label="Semi-mobiliado" />
                )}
              </div>
            )}

            <Divider />

            {imovel.descricao && (
              <>
                <section aria-label="Descrição">
                  <h2 className="text-lg font-bold text-gray-900 mb-2">Descrição</h2>
                  {imovel.descricao.trimStart().startsWith('<') ? (
                    <div
                      className="text-gray-700 text-[15px] leading-relaxed ProseMirror"
                      dangerouslySetInnerHTML={{ __html: sanitizeHtmlContent(imovel.descricao) }}
                    />
                  ) : (
                    <p className="text-gray-700 text-[15px] leading-relaxed whitespace-pre-line">
                      {imovel.descricao}
                    </p>
                  )}
                </section>
                <Divider />
              </>
            )}

            <section aria-label="Detalhes do imóvel">
              <h2 className="text-lg font-bold text-gray-900 mb-3">Detalhes</h2>
              <dl className="rounded-2xl bg-gray-50 divide-y divide-gray-200/70 px-4">
                <DetalheItem label="Tipo" value={tipoLabel[imovel.tipo] ?? imovel.tipo} />
                <DetalheItem label="Aluguel" value={`${formatarPreco(imovel.preco)}/mês`} />
                {imovel.taxa_condominio && (
                  <DetalheItem label="Condomínio" value={`${formatarPreco(imovel.taxa_condominio)}/mês`} />
                )}
                {imovel.iptu && (
                  <DetalheItem label="IPTU" value={`${formatarPreco(imovel.iptu)}/ano`} />
                )}
                <DetalheItem label="Aceita pets" value={imovel.aceita_pets ? 'Sim' : 'Não'} />
                <DetalheItem
                  label="Mobília"
                  value={imovel.mobiliado ? 'Mobiliado' : imovel.semimobiliado ? 'Semimobiliado' : 'Sem mobília'}
                />
                {imovel.visualizacoes > 0 && (
                  <DetalheItem label="Visto por" value={`${imovel.visualizacoes.toLocaleString('pt-BR')} ${imovel.visualizacoes === 1 ? 'pessoa' : 'pessoas'}`} />
                )}
              </dl>
            </section>

            <Divider />

            <section aria-label="Localização">
              <h2 className="text-lg font-bold text-gray-900 mb-3">Localização</h2>
              <a
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-3 w-full bg-gray-50 hover:bg-violet-50 rounded-2xl p-4 transition-colors group active:scale-[0.98]"
              >
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 bg-violet-100 group-hover:bg-violet-200 rounded-full flex items-center justify-center transition-colors shrink-0">
                    <MapPin size={20} className="text-violet-600" />
                  </div>
                  <div>
                    <p className="font-semibold text-gray-800 text-sm">
                      {imovel.bairro?.nome ?? 'Cuiabá'}, MT
                    </p>
                    {imovel.endereco_resumido && (
                      <p className="text-xs text-gray-400 mt-0.5">{imovel.endereco_resumido}</p>
                    )}
                  </div>
                </div>
                <span className="text-xs text-violet-600 font-semibold group-hover:underline shrink-0">
                  Ver no mapa →
                </span>
              </a>
            </section>

            <div className="lg:hidden mt-6">
              <AnuncianteCard imovel={imovel as Imovel} tipoAnunciante={tipoAnunciante} linkWpp={linkWpp} linkCompartilhar={linkCompartilhar} />
            </div>

            {similares.length > 0 && (
              <>
                <Divider />
                <section aria-label="Imóveis similares">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-lg font-bold text-gray-900">{imovel.status === 'alugado' ? 'Disponíveis no bairro' : 'Mais no bairro'}</h2>
                    {imovel.bairro && (
                      <Link
                        href={`/bairros/${imovel.bairro.slug}`}
                        className="text-xs text-violet-600 hover:underline font-medium"
                      >
                        Ver todos →
                      </Link>
                    )}
                  </div>
                  <div className="flex gap-3 overflow-x-auto scroll-hide pb-1 -mx-4 px-4 snap-x snap-mandatory sm:grid sm:grid-cols-2 sm:overflow-visible sm:mx-0 sm:px-0">
                    {similares.slice(0, 4).map(s => (
                      <div key={s.id} className="snap-start shrink-0 w-[78%] sm:w-auto">
                        <ImovelCard imovel={s as Imovel} />
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}

            {(imovel as unknown as Record<string, unknown>).observacoes && (
              <>
                <Divider />
                <section aria-label="Observações">
                  <h2 className="text-lg font-bold text-gray-900 mb-2">Observações</h2>
                  <p className="text-gray-700 text-[15px] leading-relaxed whitespace-pre-line">
                    {(imovel as unknown as Record<string, unknown>).observacoes as string}
                  </p>
                </section>
              </>
            )}

            {diasExpira > 0 && diasExpira <= 15 && (
              <div className="mt-6 flex items-center gap-2 text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-xl px-3 py-2.5">
                <CalendarClock size={14} className="shrink-0" />
                Este anúncio expira em {diasExpira} dia{diasExpira > 1 ? 's' : ''}.
              </div>
            )}

            <div className="mt-8 text-center">
              <AvisarAlugado imovelId={imovel.id} />
            </div>
          </article>

          <aside className="hidden lg:block lg:col-span-2">
            <div className="sticky top-[68px] space-y-4">
              <AnuncianteCard imovel={imovel as Imovel} tipoAnunciante={tipoAnunciante} linkWpp={linkWpp} linkCompartilhar={linkCompartilhar} showPrice />
              {banners && banners.length > 0 && <BannerSidebar banners={banners} />}
            </div>
          </aside>

        </div>
      </div>

      <RegistrarView imovelId={imovel.id} />
      <BarraAcoesImovel imovel={imovel as Imovel} />

      <Footer />
    </>
  )
}

function Fato({ icon, valor, rotulo }: { icon: React.ReactNode; valor: number; rotulo: string }) {
  return (
    <div className="flex flex-col items-center text-center px-1">
      <span className="text-gray-400" aria-hidden>{icon}</span>
      <dd className="mt-1 text-[17px] font-bold text-gray-900 tabular-nums">{valor > 0 ? valor : '—'}</dd>
      <dt className="text-[11px] text-gray-500">{rotulo}</dt>
    </div>
  )
}

function Badge({ color, icon, label }: { color: 'green' | 'violet'; icon: React.ReactNode; label: string }) {
  const cls = color === 'green'
    ? 'bg-green-50 text-green-700'
    : 'bg-violet-50 text-violet-700'
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full ${cls}`}>
      {icon}{label}
    </span>
  )
}

function DetalheItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 text-[15px]">
      <dt className="text-gray-500">{label}</dt>
      <dd className="font-medium text-gray-900 text-right">{value}</dd>
    </div>
  )
}

function Divider() {
  return <div className="border-t border-gray-100 my-8" />
}

function AnuncianteCard({
  imovel, tipoAnunciante, linkWpp, linkCompartilhar, showPrice = false,
}: {
  imovel: Imovel
  tipoAnunciante: Record<string, string>
  linkWpp: string
  linkCompartilhar: string
  showPrice?: boolean
}) {
  const WPP_ICON = (
    <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 shrink-0" aria-hidden="true">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" />
      <path d="M12 0C5.373 0 0 5.373 0 12c0 2.025.507 3.936 1.395 5.617L0 24l6.545-1.371A11.945 11.945 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 22c-1.891 0-3.651-.498-5.178-1.367l-.371-.221-3.882.813.827-3.796-.242-.392A9.944 9.944 0 012 12C2 6.477 6.477 2 12 2s10 4.477 10 10-4.477 10-10 10z" />
    </svg>
  )

  return (
    <div className="bg-white ring-1 ring-black/5 rounded-3xl p-5 shadow-[0_8px_30px_-12px_rgba(0,0,0,0.15)]">
      {showPrice && (
        <div className="pb-4 mb-4 border-b border-gray-100">
          <PrecoImovel preco={imovel.preco} precoAntigo={imovel.preco_antigo} size="xl" perMes badgePosition="inline" />
          {imovel.taxa_condominio && (
            <p className="text-xs text-gray-400 mt-1">
              + {formatarPreco(imovel.taxa_condominio)}/mês de condomínio
            </p>
          )}
          {imovel.iptu && (
            <p className="text-xs text-gray-400">
              + {formatarPreco(imovel.iptu)}/ano de IPTU
            </p>
          )}

          {/* Quem chega por aqui decide mandar mensagem olhando esta caixa.
              O que está incluso e o que vai ser exigido pesam tanto quanto o
              valor, e não podem ficar só lá em cima. */}
          <InclusosChips imovel={imovel} className="mt-2.5" />
          <GarantiasChips imovel={imovel} className="mt-1.5" />
        </div>
      )}

      <a
        href={linkWpp}
        target="_blank"
        rel="noopener noreferrer"
        className="w-full h-12 flex items-center justify-center gap-2.5 bg-green-600 hover:bg-green-700 active:bg-green-800 text-white font-semibold rounded-full text-base transition-colors"
      >
        {WPP_ICON}
        Falar pelo WhatsApp
      </a>

      <a
        href={linkCompartilhar}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-2 w-full h-11 flex items-center justify-center gap-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium rounded-full text-sm transition-colors"
      >
        {WPP_ICON}
        Compartilhar este imóvel
      </a>

      {imovel.perfil && (
        <Link
          href={`/anunciante/${imovel.perfil.id}`}
          className="mt-4 pt-4 border-t border-gray-100 flex items-center gap-3 group"
        >
          <div className="w-11 h-11 rounded-full shrink-0 overflow-hidden bg-violet-100 flex items-center justify-center ring-2 ring-transparent group-hover:ring-violet-300 transition-all">
            {imovel.perfil.foto_url ? (
              <Imagem
                src={imovel.perfil.foto_url}
                alt={imovel.perfil.nome ?? 'Anunciante'}
                width={44}
                height={44}
                className="rounded-full"
              />
            ) : (
              <span className="text-violet-700 font-bold text-lg">
                {imovel.perfil.nome?.charAt(0).toUpperCase() ?? 'A'}
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-gray-900 text-sm truncate group-hover:text-violet-700 transition-colors">
              {imovel.perfil.nome ?? 'Anunciante'}
            </p>
            <p className="text-xs text-gray-400">
              {tipoAnunciante[imovel.perfil.tipo] ?? 'Anunciante'}
              {imovel.perfil.creci && (imovel.perfil.tipo === 'corretor' || imovel.perfil.tipo === 'imobiliaria') && (
                <span className="ml-1">· CRECI {imovel.perfil.creci}</span>
              )}
            </p>
          </div>
          <span className="text-xs text-violet-500 group-hover:text-violet-700 font-medium transition-colors shrink-0">
            Ver →
          </span>
        </Link>
      )}

      <p className="text-[11px] text-gray-400 text-center mt-4 leading-tight">
        Ao entrar em contato, mencione que viu no AluguelCuiabá.
      </p>
    </div>
  )
}
