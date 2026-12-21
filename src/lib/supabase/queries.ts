import { unstable_cache } from 'next/cache'
import { createClient } from './server'
import { createPublicClient, TAG_IMOVEIS, TAG_BAIRROS } from './public'
import type { FiltrosBusca } from '@/types'
import { seedDoDia, shuffleSeeded } from '@/lib/random'

// Filtro de visibilidade pública: imóvel aparece se está ativo
// OU se foi marcado como alugado nos últimos 30 dias (mostra com faixa).
function filtroStatusPublico(): string {
  const limite = new Date()
  limite.setDate(limite.getDate() - 30)
  return `status.eq.ativo,and(status.eq.alugado,data_alugado.gt.${limite.toISOString()})`
}

// Resolve filtros que precisam de I/O extra (ex: bairro_slug → bairro_id).
// Retorna struct pronto pra ser aplicado pela função síncrona.
type ClienteLeitura =
  | Awaited<ReturnType<typeof createClient>>
  | ReturnType<typeof createPublicClient>

async function resolverFiltros(filtros: FiltrosBusca, supabase: ClienteLeitura) {
  let bairroId: string | undefined
  if (filtros.bairro_slug) {
    const { data: bairro } = await supabase
      .from('bairros').select('id').eq('slug', filtros.bairro_slug).single()
    if (bairro) bairroId = bairro.id
  }
  return { ...filtros, bairro_id: bairroId }
}

// Aplica filtros simples diretamente na query (síncrono).
function aplicarFiltros<Q extends {
  eq: (col: string, val: unknown) => Q
  gte: (col: string, val: unknown) => Q
  lte: (col: string, val: unknown) => Q
  or: (filter: string) => Q
}>(query: Q, f: FiltrosBusca & { bairro_id?: string }): Q {
  if (f.tipo) query = query.eq('tipo', f.tipo)
  if (f.preco_min) query = query.gte('preco', f.preco_min)
  if (f.preco_max) query = query.lte('preco', f.preco_max)
  if (f.quartos_min) query = query.gte('quartos', f.quartos_min)
  if (f.aceita_pets) query = query.eq('aceita_pets', true)
  if (f.mobiliado) query = query.eq('mobiliado', true)
  if (f.taxa_condo_min) query = query.gte('taxa_condominio', f.taxa_condo_min)
  if (f.taxa_condo_max) query = query.lte('taxa_condominio', f.taxa_condo_max)
  if (f.iptu_min) query = query.gte('iptu', f.iptu_min)
  if (f.iptu_max) query = query.lte('iptu', f.iptu_max)

  if (f.q) {
    const termo = `%${f.q.replace(/[%_]/g, '')}%`
    query = query.or(`titulo.ilike.${termo},descricao.ilike.${termo}`)
  }

  if (f.tipo_anunciante) query = query.eq('perfis.tipo', f.tipo_anunciante)
  if (f.bairro_id) query = query.eq('bairro_id', f.bairro_id)

  if (f.bbox) {
    const [minLng, minLat, maxLng, maxLat] = f.bbox
    query = query
      .gte('lat', minLat).lte('lat', maxLat)
      .gte('lng', minLng).lte('lng', maxLng)
  }
  return query
}

/**
 * A home sem filtro é a página mais visitada do site — e a mais cara: no
 * modo "relevantes" ela lê a lista INTEIRA de ids só pra embaralhar. Com
 * 20 imóveis ninguém sente; com 10 mil, é isso a cada visita, inclusive
 * de robô de busca.
 *
 * Em cache, essa consulta acontece uma vez por minuto em vez de uma vez
 * por visitante. Só o caso sem filtro entra aqui: cachear cada combinação
 * de filtro (e cada movimento do mapa, que vira `bbox`) encheria o cache
 * de entradas que ninguém pede duas vezes.
 */
const buscarImoveisSemFiltro = unstable_cache(
  async (pagina: number, porPagina: number) => buscarImoveis({}, pagina, porPagina),
  ['imoveis-sem-filtro'],
  { revalidate: 60, tags: [TAG_IMOVEIS] },
)

// A home monta `filtros` com TODAS as chaves, a maioria `undefined`. Contar
// chaves (`Object.keys(...).length === 0`) nunca dava zero, então o cache sem
// filtro nunca era usado: toda visita à home ia direto no banco (lista e
// mapa). O que importa é se algum filtro tem valor.
function semFiltro(filtros: FiltrosBusca): boolean {
  return Object.values(filtros).every(v => v === undefined || v === null || v === '')
}

export async function getImoveis(filtros: FiltrosBusca = {}, pagina = 1, porPagina = 24) {
  if (semFiltro(filtros)) {
    return buscarImoveisSemFiltro(pagina, porPagina)
  }
  return buscarImoveis(filtros, pagina, porPagina)
}

async function buscarImoveis(filtros: FiltrosBusca = {}, pagina = 1, porPagina = 24) {
  const supabase = createPublicClient()
  const offset = (pagina - 1) * porPagina

  const selectStr = filtros.tipo_anunciante
    ? `*, bairro:bairros(*), condominio:condominios(*), fotos(*), perfil:perfis!inner(id, tipo, nome, telefone)`
    : `*, bairro:bairros(*), condominio:condominios(*), fotos(*), perfil:perfis(id, tipo, nome, telefone)`

  // Modo "relevantes" (default): random estável por dia, com destaques no topo.
  // Pra isso precisamos saber a lista completa de ids antes de paginar.
  const usarRandom = !filtros.ordenar || filtros.ordenar === 'relevantes'

  const fResolv = await resolverFiltros(filtros, supabase)

  if (usarRandom) {
    // Pra filtrar por tipo_anunciante precisamos do inner join — incluímos no select
    const idsSelect = fResolv.tipo_anunciante
      ? '*, perfis!inner(tipo)' // select abrangente; pegamos só id/destaque depois
      : 'id, destaque, status'
    let idsQuery = supabase
      .from('imoveis')
      .select(idsSelect)
      .or(filtroStatusPublico())
    idsQuery = aplicarFiltros(idsQuery, fResolv)

    const { data: linhas, error: erroIds } = await idsQuery
    if (erroIds || !linhas) return { data: [], count: 0, error: erroIds }

    type Linha = { id: string; destaque: boolean; status: string }
    const seed = seedDoDia()
    const lista = linhas as unknown as Linha[]
    // Alugado vai para o fim: fica como prova de que o site aluga, sem
    // ocupar o topo, que é o lugar de quem ainda está disponível.
    const disponiveis = lista.filter(l => l.status !== 'alugado')
    const destaques = shuffleSeeded(disponiveis.filter(l => l.destaque), seed)
    const normais = shuffleSeeded(disponiveis.filter(l => !l.destaque), seed + 1)
    const alugados = shuffleSeeded(lista.filter(l => l.status === 'alugado'), seed + 2)
    const ordenado = [...destaques, ...normais, ...alugados]
    const total = ordenado.length
    const slice = ordenado.slice(offset, offset + porPagina).map(l => l.id)

    if (slice.length === 0) return { data: [], count: total, error: null }

    const { data: imoveis, error } = await supabase
      .from('imoveis')
      .select(selectStr)
      .in('id', slice)
      .order('ordem', { referencedTable: 'fotos' })
    if (error || !imoveis) return { data: [], count: total, error }

    // Re-ordena na ordem do slice (Supabase .in() não preserva ordem)
    const porId = new Map((imoveis as { id: string }[]).map(i => [i.id, i]))
    const data = slice.map(id => porId.get(id)).filter(Boolean)
    return { data, count: total, error: null }
  }

  // Modos explícitos (recentes / menor_preco / maior_preco): paginação direta no banco.
  let query = supabase
    .from('imoveis')
    .select(selectStr, { count: 'exact' })
    .or(filtroStatusPublico())
    .order('ordem', { referencedTable: 'fotos' })
    .range(offset, offset + porPagina - 1)

  if (filtros.ordenar === 'recentes') {
    query = query.order('created_at', { ascending: false })
  } else if (filtros.ordenar === 'menor_preco') {
    query = query.order('preco', { ascending: true })
  } else if (filtros.ordenar === 'maior_preco') {
    query = query.order('preco', { ascending: false })
  }

  query = aplicarFiltros(query, fResolv)
  return query
}

// Versão leve só para o mapa: retorna apenas lat/lng/preco/título/slug
// + foto principal. Limite alto para mostrar todos os pins.
const buscarMapaSemFiltro = unstable_cache(
  async () => buscarImoveisParaMapa({}),
  ['mapa-sem-filtro'],
  { revalidate: 300, tags: [TAG_IMOVEIS] },
)

export async function getImoveisParaMapa(filtros: FiltrosBusca = {}) {
  if (semFiltro(filtros)) return buscarMapaSemFiltro()
  return buscarImoveisParaMapa(filtros)
}

async function buscarImoveisParaMapa(filtros: FiltrosBusca = {}) {
  const supabase = createPublicClient()

  // O pin usa UMA foto (a principal, ou a primeira da ordem). Trazer todas
  // era carregar ~15 linhas por imóvel pra descartar 14: com 500 imóveis no
  // mapa, milhares de linhas montadas a cada consulta. A ordenação aqui
  // repete o critério do componente, e o limite por imóvel devolve só ela.
  let query = supabase
    .from('imoveis')
    .select('id, slug, titulo, preco, preco_antigo, lat, lng, status, data_alugado, bairro:bairros(slug, nome), fotos(url, principal, ordem)')
    .or(filtroStatusPublico())
    .order('principal', { referencedTable: 'fotos', ascending: false })
    .order('ordem', { referencedTable: 'fotos' })
    .limit(1, { referencedTable: 'fotos' })
    .not('lat', 'is', null)
    .not('lng', 'is', null)
    .limit(500)

  if (filtros.tipo) query = query.eq('tipo', filtros.tipo)
  if (filtros.preco_min) query = query.gte('preco', filtros.preco_min)
  if (filtros.preco_max) query = query.lte('preco', filtros.preco_max)
  if (filtros.quartos_min) query = query.gte('quartos', filtros.quartos_min)

  if (filtros.bairro_slug) {
    const { data: bairro } = await supabase
      .from('bairros')
      .select('id')
      .eq('slug', filtros.bairro_slug)
      .single()
    if (bairro) query = query.eq('bairro_id', bairro.id)
  }

  if (filtros.q) {
    const termo = `%${filtros.q.replace(/[%_]/g, '')}%`
    query = query.or(`titulo.ilike.${termo},descricao.ilike.${termo}`)
  }

  return query
}

export async function getImovelPorId(idOrSlug: string) {
  // Leitura pública → cliente sem cookie (permite ISR/cache da página).
  const supabase = createPublicClient()
  const selectStr = `*, bairro:bairros(*), condominio:condominios(*), fotos(*), perfil:perfis(*)`
  const filtroStatus = filtroStatusPublico()

  const bySlug = await supabase
    .from('imoveis')
    .select(selectStr)
    .eq('slug', idOrSlug)
    .or(filtroStatus)
    .order('ordem', { referencedTable: 'fotos' })
    .maybeSingle()
  if (bySlug.data) return { data: bySlug.data, error: null }
  return supabase
    .from('imoveis')
    .select(selectStr)
    .eq('id', idOrSlug)
    .or(filtroStatus)
    .single()
}

// Lista pequena, pedida por quase toda página pública e que muda quando
// alguém cadastra um bairro novo — ou seja, raramente.
export const getBairros = unstable_cache(
  async () => {
    const supabase = createPublicClient()
    return supabase.from('bairros').select('*').order('nome')
  },
  ['bairros'],
  { revalidate: 3600, tags: [TAG_BAIRROS] },
)

export async function getBairroPorSlug(slug: string) {
  const supabase = createPublicClient()
  return supabase.from('bairros').select('*').eq('slug', slug).single()
}

export async function getImoveisPorBairro(bairroId: string) {
  const supabase = createPublicClient()
  return supabase
    .from('imoveis')
    .select(`*, fotos(*), bairro:bairros(*)`)
    .eq('bairro_id', bairroId)
    .or(filtroStatusPublico())
    .order('ordem', { referencedTable: 'fotos' })
    .order('destaque', { ascending: false })
    .order('created_at', { ascending: false })
}

export async function getCondominios() {
  const supabase = createPublicClient()
  return supabase.from('condominios').select('*, bairro:bairros(*)').order('nome')
}

export async function getImoveisSimilares(bairroId: string, excluirId: string, limite = 6) {
  const supabase = createPublicClient()
  return supabase
    .from('imoveis')
    .select(`*, fotos(*), bairro:bairros(*)`)
    .eq('bairro_id', bairroId)
    .or(filtroStatusPublico())
    .neq('id', excluirId)
    .order('ordem', { referencedTable: 'fotos' })
    .order('destaque', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(limite)
}

export async function getPerfil(userId: string) {
  const supabase = await createClient()
  return supabase.from('perfis').select('*').eq('id', userId).single()
}

export async function getMeusImoveis(userId: string) {
  const supabase = await createClient()
  return supabase
    .from('imoveis')
    .select(`*, bairro:bairros(*), fotos(*)`)
    .eq('user_id', userId)
    .order('ordem', { referencedTable: 'fotos' })
    .order('created_at', { ascending: false })
}

export async function getBannersSidebar() {
  const supabase = createPublicClient()
  return supabase
    .from('banners_sidebar')
    .select('id, imagem_url, link_url, ordem')
    .eq('ativo', true)
    .order('ordem')
    .limit(10)
}

export async function getPerfilPublico(userId: string) {
  const supabase = createPublicClient()
  return supabase
    .from('perfis')
    .select('id, nome, foto_url, tipo, creci, created_at')
    .eq('id', userId)
    .single()
}

export async function getImoveisDoAnunciante(userId: string) {
  const supabase = createPublicClient()
  return supabase
    .from('imoveis')
    .select(`*, bairro:bairros(*), fotos(*), perfil:perfis(id, nome, foto_url, tipo)`)
    .eq('user_id', userId)
    .or(filtroStatusPublico())
    .order('ordem', { referencedTable: 'fotos' })
    .order('destaque', { ascending: false })
    .order('created_at', { ascending: false })
}
