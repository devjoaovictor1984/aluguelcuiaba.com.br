import { notFound } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, Home, User, Shield, Calendar, DollarSign, Pencil, Repeat, XCircle, FileSignature, FileText, KeyRound,
  FileInput,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { exigirAcessoCRM } from '@/lib/crm/acesso'
import { urlsFotosInventario } from '@/lib/crm/inventario-fotos'
import { ParcelaRow, type Parcela } from './_components/parcela-row'
import { AcoesContrato } from './_components/acoes-contrato'
import { MoradoresSecao, type MoradorRow, type PessoaOpcao } from './_components/moradores-secao'
import { IntervenientesSecao } from './_components/intervenientes-secao'
import { RepassesParceiros } from './_components/repasses-parceiros'
import { comissaoSugerida, emReais, parcelaEmAberto, recebimentoPrimeiroAluguel, statusAssinatura } from '@/lib/contratos/intervenientes'
import { situacaoDocumento } from '@/lib/contratos/intervenientes-dados'
import { carregarRepasses } from '@/lib/contratos/intervenientes-repasses'
import type { IntervenienteLinha } from '@/components/crm/intervenientes/lista-intervenientes'
import { InventarioSecao, type ItemInventario } from './_components/inventario-secao'
import { ApolicesSecao, type ApoliceRow } from './_components/apolices-secao'
import { SegurosSecao } from './_components/seguros-secao'
import { SinistroSecao, type SinistroRow } from './_components/sinistro-secao'
import { SeguroIncendioAviso } from './_components/seguro-incendio-aviso'
import { situacaoSeguroIncendio } from '@/lib/crm/seguro-incendio-situacao'
import { moradoresQueAssinam } from '@/lib/crm/papel-morador'
import { DistratoSecao, type DistratoRow } from './_components/distrato-secao'
import { AditivosSecao, type AditivoRow } from './_components/aditivos-secao'
import type { AssinaturaAditivos, SugestaoSignatario } from '@/components/crm/termos-aditivos-secao'
import { carregarProcessosAssinatura } from '@/lib/crm/assinatura-painel'
import { referenciaOriginarioPadrao } from '@/lib/crm/contrato-originario'
import { ReajusteSecao, type ReajusteRow } from './_components/reajuste-secao'
import { RegerarParcelasBotao } from './_components/regerar-parcelas'
import { BASE_COMISSAO_LABEL, type BaseComissao } from '@/lib/crm/calculos'
import { janelaReajuste, marcoNaJanela } from '@/lib/contratos/reajuste'
import { BadgeMarco } from '@/components/painel/badge-marco'
import { TimelineEventos, type EventoRow } from './_components/timeline-eventos'
import { DocsPartesContrato } from './_components/docs-partes'
import { BotaoExcluirContrato } from './_components/botao-excluir'
import { QuitarAVista } from './_components/quitar-a-vista'
import { AcordoQuitacao, AcordosFeitos, type AcordoRow } from './_components/acordo-quitacao'

const STATUS_COR: Record<string, string> = {
  ativo: 'bg-green-100 text-green-700',
  encerrado: 'bg-gray-100 text-gray-600',
  rescindido: 'bg-red-100 text-red-600',
  inadimplente: 'bg-orange-100 text-orange-700',
  rascunho: 'bg-gray-100 text-gray-500',
}

const GARANTIA_LABEL: Record<string, string> = {
  fiador: 'Fiador',
  caucao: 'Caução',
  seguro_fianca: 'Seguro fiança',
  sem_garantia: 'Sem garantia',
}

function fmtBRL(v: number | null): string {
  if (v == null) return '—'
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)
}

function fmtData(d: string | null): string {
  if (!d) return '—'
  return new Date(d + (d.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('pt-BR')
}

export default async function ContratoDetalhePage({ params }: { params: Promise<{ id: string }> }) {
  const acesso = await exigirAcessoCRM()
  const { id } = await params
  const supabase = await createClient()

  const { data: contrato } = await supabase
    .from('contratos_locacao')
    .select(`
      *,
      imovel:imoveis(id, titulo, endereco_resumido, bairro:bairros(nome)),
      inquilino:pessoas!inquilino_id(id, nome, cpf_cnpj, telefone, whatsapp, email, conjuge_nome),
      proprietario:pessoas!proprietario_id(id, nome, cpf_cnpj, telefone, pix_tipo, pix_chave, email),
      fiador:pessoas!fiador_id(id, nome, cpf_cnpj, telefone, email)
    `)
    .eq('id', id)
    .eq('user_id', acesso.userId)
    .single()

  if (!contrato) notFound()

  // IPTU e condomínio cobrados no boleto são do proprietário — a imobiliária
  // só passa por dentro. A taxa pode incidir só no aluguel ou no pacote.
  const encargosMensais = Number(contrato.iptu_mensal ?? 0) + Number(contrato.condominio_mensal ?? 0)
  const baseComissao = (contrato.taxa_admin_base ?? 'aluguel') as BaseComissao

  const [
    { data: parcelas },
    { data: moradoresRaw },
    { data: pessoasUser },
    { data: reajustesRaw },
    { data: eventosRaw },
  ] = await Promise.all([
    supabase
      .from('parcelas_aluguel')
      .select('*')
      .eq('contrato_id', id)
      .order('numero', { ascending: true }),
    supabase
      .from('contratos_moradores')
      .select(`
        id, papel, parentesco, mora_no_imovel, observacao, assina_contrato,
        consumos_titular, atividade_no_imovel, titularidade_confirmada_em,
        pessoa:pessoas(id, nome, cpf_cnpj, telefone, email)
      `)
      .eq('contrato_id', id)
      .order('created_at', { ascending: true }),
    supabase
      .from('pessoas')
      .select('id, nome, tipo, cpf_cnpj')
      .eq('user_id', acesso.userId)
      .is('deleted_at', null)
      .order('nome', { ascending: true }),
    supabase
      .from('reajustes_historico')
      .select('id, data_efetiva, valor_antigo, valor_novo, percentual, indice_usado, parcelas_afetadas, observacao, created_at')
      .eq('contrato_id', id)
      .order('data_efetiva', { ascending: false }),
    supabase
      .from('eventos_contrato')
      .select('id, tipo, descricao, metadata, created_at')
      .eq('contrato_id', id)
      .order('created_at', { ascending: false })
      .limit(200),
  ])

  const moradores: MoradorRow[] = (moradoresRaw ?? []).map((m: {
    id: string
    papel: string
    parentesco: string | null
    mora_no_imovel: boolean
    observacao: string | null
    consumos_titular?: string[] | null
    atividade_no_imovel?: string | null
    titularidade_confirmada_em?: string | null
    pessoa: { id: string; nome: string; cpf_cnpj: string | null; telefone: string | null } | { id: string; nome: string; cpf_cnpj: string | null; telefone: string | null }[] | null
  }) => ({
    id: m.id,
    papel: (m.papel as MoradorRow['papel']) ?? 'morador',
    parentesco: m.parentesco as MoradorRow['parentesco'],
    mora_no_imovel: m.mora_no_imovel ?? true,
    observacao: m.observacao,
    consumos_titular: m.consumos_titular ?? [],
    atividade_no_imovel: m.atividade_no_imovel ?? null,
    titularidade_confirmada_em: m.titularidade_confirmada_em ?? null,
    pessoa: Array.isArray(m.pessoa) ? m.pessoa[0] ?? null : m.pessoa,
  }))

  const pessoasDisponiveis: PessoaOpcao[] = (pessoasUser ?? []) as PessoaOpcao[]

  // Intervenientes anuentes (v110). Sem Pix na carga da página: a chave só é
  // buscada ao editar ou ao pagar.
  const [{ data: intervenientesRaw }, docInt, repasses] = await Promise.all([
    supabase.from('contrato_intervenientes')
      .select('id, nome, tipo_pessoa, cpf_cnpj, creci, creci_uf, participacao, participacao_descricao, participa_comissao, comissao_percentual, assinatura_obrigatoria')
      .eq('contrato_id', id).is('removido_em', null).order('ordem', { ascending: true }),
    situacaoDocumento(supabase, id),
    carregarRepasses(supabase, id),
  ])
  const idsInt = (intervenientesRaw ?? []).map(i => i.id)
  const { data: assinaturasInt } = idsInt.length > 0
    ? await supabase.from('contrato_assinatura_signatarios')
        .select('interveniente_id, status, convite_enviado_em, visualizado_em, created_at, processo:contrato_assinaturas!inner(status)')
        .in('interveniente_id', idsInt).order('created_at', { ascending: false })
    : { data: [] }
  const intervenientes: IntervenienteLinha[] = (intervenientesRaw ?? []).map(i => {
    const sig = (assinaturasInt ?? []).find(a => a.interveniente_id === i.id)
    const proc = Array.isArray(sig?.processo) ? sig?.processo[0] : sig?.processo
    return {
      ...i, comissao_percentual: Number(i.comissao_percentual) || 0,
      assinatura: statusAssinatura(sig, (proc as { status: string } | undefined)?.status),
    } as IntervenienteLinha
  })
  const comissaoBase = comissaoSugerida(contrato)

  // Inventário de bens (mobília item a item)
  const { data: inventarioRaw } = await supabase
    .from('contrato_inventario_itens')
    .select('id, descricao, quantidade, marca_modelo, estado, observacao, foto_path')
    .eq('contrato_id', id)
    .order('ordem', { ascending: true })

  // A foto mora em bucket privado: a tela recebe signed URL, nunca o path.
  const urlsInventario = await urlsFotosInventario(
    createAdminClient(),
    (inventarioRaw ?? []).map(it => it.foto_path),
  )
  const inventario: ItemInventario[] = (inventarioRaw ?? []).map(it => ({
    id: it.id,
    descricao: it.descricao,
    quantidade: it.quantidade,
    marca_modelo: it.marca_modelo,
    estado: it.estado,
    observacao: it.observacao,
    foto_url: it.foto_path ? urlsInventario[it.foto_path] ?? null : null,
  }))

  // Sinistros do seguro fiança (v102). O total coberto sai das próprias
  // parcelas: é o que a seguradora pagou, não um valor digitado à parte.
  const { data: sinistrosRaw } = await supabase
    .from('contrato_sinistros')
    .select('id, seguradora, numero, aberto_em, encerrado_em, status, motivo, observacoes')
    .eq('contrato_id', id)
    .order('aberto_em', { ascending: false })

  const sinistros: SinistroRow[] = (sinistrosRaw ?? []).map(s => {
    const cobertas = (parcelas ?? []).filter(
      (p: { sinistro_id?: string | null }) => p.sinistro_id === s.id,
    )
    return {
      ...s,
      total_coberto: cobertas.reduce(
        (soma: number, p: { valor_pago?: number | null; valor_total?: number | null }) =>
          soma + Number(p.valor_pago ?? p.valor_total ?? 0),
        0,
      ),
      parcelas_cobertas: cobertas.length,
    }
  })
  const sinistroAberto = sinistros.some(s => s.status === 'aberto')

  // Apólices anexadas (incêndio e fiança). Uma por tipo: a mais recente
  // ganha a vaga, então reanexar depois da renovação já mostra a nova.
  const { data: apolicesRaw } = await supabase
    .from('contratos_documentos')
    .select('id, tipo, origem, nome, nome_original, seguradora, apolice_numero, vigencia_inicio, vigencia_fim, observacoes, tamanho_bytes, created_at')
    .eq('contrato_id', id)
    .in('tipo', ['apolice_incendio', 'apolice_fianca'])
    .order('created_at', { ascending: false })
  const apolices: ApoliceRow[] = []
  for (const a of (apolicesRaw ?? []) as ApoliceRow[]) {
    if (!apolices.some(x => x.tipo === a.tipo)) apolices.push(a)
  }
  // Quantas apólices de incêndio já passaram por este contrato: a partir
  // da segunda, houve renovação, e vale dizer isso na tela.
  const historicoIncendio = (apolicesRaw ?? [])
    .filter((a: { tipo: string }) => a.tipo === 'apolice_incendio').length

  // Situação do seguro incêndio (v104) — calculada, nunca gravada.
  const seguroIncendio = situacaoSeguroIncendio(contrato, apolices)

  // Termos aditivos do contrato
  const { data: aditivosRaw } = await supabase
    .from('contratos_aditivos')
    .select('id, numero, data_aditivo, tipo, titulo, objeto, testemunha_ids, contrato_originario_ref, clausulas, fechamento')
    .eq('contrato_id', id)
    .order('numero', { ascending: true })
  // Assinatura eletrônica dos aditivos: processos de cada um + quem assina.
  // As sugestões seguem os blocos de assinatura do PDF do aditivo
  // (aditivo-pdf.tsx) — o NOME tem que bater, é por ele que a assinatura
  // desenhada cai na linha certa.
  const aditivosLista = (aditivosRaw ?? []) as AditivoRow[]
  const baseUrlAss = process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXT_PUBLIC_SITE_URL ?? ''
  const assinaturaAditivos: AssinaturaAditivos['porAditivo'] = {}
  // Número e data do contrato só entram no aditivo se ele foi assinado aqui
  const originarioPadrao = await referenciaOriginarioPadrao(supabase, 'locacao', { id, codigo: contrato.codigo })
  // Foro do texto padrão das cláusulas: mesma regra do PDF (cidade da imobiliária, senão Cuiabá)
  const { data: perfilForo } = await supabase
    .from('perfis').select('endereco_cidade, endereco_uf').eq('id', acesso.userId).maybeSingle()
  const cidadeUfAditivo = perfilForo?.endereco_cidade && perfilForo?.endereco_uf
    ? `${perfilForo.endereco_cidade}-${perfilForo.endereco_uf}` : 'Cuiabá-MT'
  // Distrato do contrato — um por contrato (UNIQUE em contratos_distratos).
  const { data: distratoRaw } = await supabase
    .from('contratos_distratos')
    .select(
      'id, data_distrato, data_desocupacao, motivo, titulo, objeto, ' +
      'multa_valor, multa_dispensada, debitos_valor, caucao_devolver, acerto_observacao, ' +
      'quitacao_reciproca, testemunha_ids, contrato_originario_ref, clausulas, fechamento',
    )
    .eq('contrato_id', id)
    .maybeSingle()
  const distrato = (distratoRaw ?? null) as DistratoRow | null

  // Quem assina: as mesmas partes que o PDF imprime embaixo de cada linha
  // (o NOME tem que bater, é por ele que a assinatura desenhada cai no
  // lugar certo). Serve ao aditivo e ao distrato — montado uma vez só.
  type ParteAss = { nome: string; email?: string | null; conjuge_nome?: string | null }
  const um = (v: unknown): ParteAss | null =>
    (Array.isArray(v) ? (v[0] ?? null) : (v ?? null)) as ParteAss | null
  const inqAss = um(contrato.inquilino)
  const propAss = um(contrato.proprietario)
  const fiaAss = um(contrato.fiador)

  const { data: { user: userAss } } = await supabase.auth.getUser()
  const { data: perfilAss } = await supabase
    .from('perfis').select('nome').eq('id', acesso.userId).maybeSingle()

  // Com administração, a linha do locador é do corretor responsável (perfil.nome), igual ao PDF
  const temAdmAss = Number(contrato.taxa_admin_valor ?? 0) > 0
  const papelConjuge = contrato.conjuge_inquilino_papel ?? 'solidario'
  const partesAss = [
    temAdmAss && perfilAss?.nome
      ? { nome: perfilAss.nome, email: userAss?.email ?? '', papel: 'Locador(a) — p.p. administradora' }
      : propAss?.nome ? { nome: propAss.nome, email: propAss.email ?? '', papel: 'Locador(a)' } : null,
    inqAss?.nome ? { nome: inqAss.nome, email: inqAss.email ?? '', papel: 'Locatário(a)' } : null,
    inqAss?.conjuge_nome && papelConjuge !== 'nao_participa'
      ? { nome: inqAss.conjuge_nome, email: '', papel: papelConjuge === 'solidario' ? 'Locatário(a) solidário(a)' : 'Cônjuge anuente' }
      : null,
    contrato.garantia_tipo === 'fiador' && fiaAss?.nome
      ? { nome: fiaAss.nome, email: fiaAss.email ?? '', papel: 'Fiador(a)' }
      : null,
    // Moradores que assinam o contrato assinam o aditivo e o distrato
    // também: os dois alteram ou encerram o instrumento que eles
    // assinaram. As regras são as mesmas das rotas de PDF.
    ...moradoresQueAssinam<{ nome: string; email: string | null }>(moradoresRaw, { finalidade: (contrato.finalidade ?? 'residencial') as 'residencial' | 'comercial' | 'misto' })
      .map(m => ({ nome: m.pessoa.nome, email: m.pessoa.email ?? '', papel: m.rotulo })),
  ].filter((s): s is SugestaoSignatario => !!s)

  // Testemunhas escolhidas em qualquer um dos documentos, numa busca só.
  const idsTest = [...new Set([
    ...aditivosLista.flatMap(a => a.testemunha_ids ?? []),
    ...(distrato?.testemunha_ids ?? []),
  ])]
  const { data: testAss } = idsTest.length > 0
    ? await supabase.from('pessoas').select('id, nome, email').in('id', idsTest).eq('user_id', acesso.userId)
    : { data: [] as Array<{ id: string; nome: string; email: string | null }> }
  const sugestoesTestemunhas = (ids: string[] | null) => (ids ?? [])
    .map(tid => (testAss ?? []).find(t => t.id === tid))
    .filter((t): t is { id: string; nome: string; email: string | null } => !!t)
    .map(t => ({ nome: t.nome, email: t.email ?? '', papel: 'Testemunha' }))

  if (aditivosLista.length > 0) {
    const processosPorAditivo = await Promise.all(
      aditivosLista.map(a => carregarProcessosAssinatura(acesso.userId, 'aditivo_locacao', a.id)),
    )
    aditivosLista.forEach((a, i) => {
      assinaturaAditivos[a.id] = {
        processos: processosPorAditivo[i],
        sugestoes: [...partesAss, ...sugestoesTestemunhas(a.testemunha_ids ?? null)],
      }
    })
  }

  const processosDistrato = distrato
    ? await carregarProcessosAssinatura(acesso.userId, 'distrato_locacao', distrato.id)
    : []

  const reajustes: ReajusteRow[] = ((reajustesRaw ?? []) as ReajusteRow[]).map(r => ({
    ...r,
    percentual: Number(r.percentual),
    valor_antigo: Number(r.valor_antigo),
    valor_novo: Number(r.valor_novo),
  }))
  const eventos: EventoRow[] = (eventosRaw ?? []) as EventoRow[]

  const lista = parcelas ?? []
  const pagas = lista.filter(p => p.status_pagamento === 'pago').length
  const atrasadas = lista.filter(p => {
    if (p.status_pagamento === 'pago') return false
    return new Date(p.vencimento) < new Date()
  }).length
  const parcelasFuturas = lista.filter(p => p.status_pagamento !== 'pago').length
  const proximaParcela = lista.find(p => p.status_pagamento !== 'pago')

  // Quitação à vista: parcelas em aberto a serem marcadas como pagas de uma vez
  const parcelasAbertas = lista.filter(p => p.status_pagamento !== 'pago')
  // Coluna do seguro fiança na tabela: só quando alguma parcela cobra seguro.
  const mostrarColunaSeguro = lista.some(p => Number(p.valor_seguro ?? 0) > 0)
  const valorAbertoTotal = parcelasAbertas.reduce((s, p) => s + Number(p.valor_total ?? 0), 0)
  const dataSugeridaAVista = contrato.data_pagamento_antecipado || new Date().toISOString().slice(0, 10)

  // Acordo de quitação (v109): só parcela realmente em aberto (pendente/atrasada).
  const parcelasNegociaveis = lista
    .filter(p => ['pendente', 'atrasado'].includes(p.status_pagamento) && !p.acordo_id)
    .map(p => ({
      id: p.id, numero: p.numero, vencimento: p.vencimento,
      valor_aluguel: Number(p.valor_aluguel ?? 0), valor_seguro: Number(p.valor_seguro ?? 0),
      valor_iptu: Number(p.valor_iptu ?? 0), valor_condominio: Number(p.valor_condominio ?? 0),
      valor_total: Number(p.valor_total ?? 0), valor_comissao: Number(p.valor_comissao ?? 0),
    }))
  // Sem a v109 a tabela não existe: a consulta falha e a lista fica vazia.
  const { data: acordosDb } = await supabase
    .from('contratos_acordos')
    .select('id, data_pagamento, valor_original, valor_acordado, observacao, parcelas')
    .eq('contrato_id', id)
    .order('created_at')
  const acordos: AcordoRow[] = (acordosDb ?? []).map(a => ({
    id: a.id, data_pagamento: a.data_pagamento, observacao: a.observacao,
    valor_original: Number(a.valor_original), valor_acordado: Number(a.valor_acordado),
    numeros: ((a.parcelas ?? []) as Array<{ numero: number }>).map(x => x.numero).sort((x, y) => x - y),
  }))

  const imovel = Array.isArray(contrato.imovel) ? contrato.imovel[0] : contrato.imovel
  const inquilino = Array.isArray(contrato.inquilino) ? contrato.inquilino[0] : contrato.inquilino
  const proprietario = Array.isArray(contrato.proprietario) ? contrato.proprietario[0] : contrato.proprietario
  const fiador = Array.isArray(contrato.fiador) ? contrato.fiador[0] : contrato.fiador
  const bairro = imovel && (Array.isArray(imovel.bairro) ? imovel.bairro[0] : imovel.bairro)

  // 12 meses → 1º reajuste, 24 → 2º, fim da vigência → renovação. A etiqueta
  // aparece no último mês antes da data. Contrato encerrado não tem prazo
  // correndo.
  const marco = ['encerrado', 'rescindido'].includes(contrato.status)
    ? null
    : marcoNaJanela(contrato)

  return (
    <div className="p-4 sm:p-6 space-y-4 sm:space-y-5">
      <div>
        <Link href="/painel/contratos" className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-violet-700 mb-2">
          <ArrowLeft size={12} /> Contratos
        </Link>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-xl font-bold text-gray-900 font-mono">{contrato.codigo}</h1>
            <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${STATUS_COR[contrato.status]}`}>
              {contrato.status}
            </span>
            {marco && <BadgeMarco marco={marco} longo />}
            {contrato.importado && (
              <span
                className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full bg-amber-100 text-amber-800"
                title="Assinado fora da plataforma. O instrumento original é o PDF anexado; daqui saem os reajustes e aditivos."
              >
                <FileInput size={12} /> Importado
              </span>
            )}
            <span className="text-xs text-gray-400">
              {pagas}/{lista.length} parcelas pagas
              {atrasadas > 0 && <span className="text-red-600 font-semibold ml-2">· {atrasadas} atrasada{atrasadas === 1 ? '' : 's'}</span>}
            </span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <RegerarParcelasBotao
              contratoId={id}
              contratoCodigo={contrato.codigo}
              diaVencimentoAtual={contrato.dia_vencimento}
              dataPrimeiroAluguelAtual={contrato.data_primeiro_aluguel}
              valorAluguelAtual={Number(contrato.valor_aluguel)}
              valorSeguroAtual={Number(contrato.valor_seguro_fianca_mensal ?? 0)}
              iptuAtual={Number(contrato.iptu_mensal ?? 0)}
              condominioAtual={Number(contrato.condominio_mensal ?? 0)}
              taxaAdminTipo={contrato.taxa_admin_tipo}
              taxaAdminValor={Number(contrato.taxa_admin_valor)}
              taxaAdminBase={(contrato.taxa_admin_base ?? 'aluguel') as BaseComissao}
              primeiraParcelaCheiaAtual={contrato.primeira_parcela_cheia}
              duracaoMeses={contrato.duracao_meses}
              parcelas={lista.map(p => ({ numero: p.numero, status_pagamento: p.status_pagamento, mes_referencia: p.mes_referencia }))}
            />
            <AcoesContrato
              contratoId={id}
              contratoCodigo={contrato.codigo}
              dataTerminoAtual={contrato.data_termino}
              valorAluguelAtual={contrato.valor_aluguel}
              valorSeguroAtual={contrato.valor_seguro_fianca_mensal ?? 0}
              duracaoMesesAtual={contrato.duracao_meses}
              diaVencimentoAtual={contrato.dia_vencimento}
              jaEncerrado={['encerrado', 'rescindido'].includes(contrato.status)}
            />
            <Link
              href={`/painel/contratos/${id}/vistorias`}
              className="flex items-center gap-1.5 text-sm text-amber-700 hover:text-amber-800 border border-amber-200 hover:border-amber-400 hover:bg-amber-50 px-3 py-1.5 rounded-xl transition-colors"
            >
              <FileSignature size={13} /> Vistorias
            </Link>
            <Link
              href={`/painel/contratos/${id}/termo-chaves`}
              className="flex items-center gap-1.5 text-sm text-amber-700 hover:text-amber-800 border border-amber-200 hover:border-amber-400 hover:bg-amber-50 px-3 py-1.5 rounded-xl transition-colors"
            >
              <KeyRound size={13} /> Termo de chaves
            </Link>
            <Link
              href={`/painel/contratos/${id}/gerar`}
              className="flex items-center gap-1.5 text-sm text-white bg-violet-700 hover:bg-violet-800 px-3 py-1.5 rounded-xl transition-colors font-semibold"
            >
              <FileText size={13} /> Gerar contrato
            </Link>
            <Link
              href={`/painel/contratos/${id}/editar`}
              className="flex items-center gap-1.5 text-sm text-violet-700 hover:text-violet-800 border border-violet-200 hover:border-violet-400 hover:bg-violet-50 px-3 py-1.5 rounded-xl transition-colors"
            >
              <Pencil size={13} /> Editar
            </Link>
          </div>
        </div>
      </div>

      {contrato.contrato_anterior_id && (
        <div className="bg-violet-50 border border-violet-100 text-violet-900 text-sm rounded-xl px-4 py-2.5 flex items-center gap-2">
          <Repeat size={14} className="text-violet-600" />
          <span>Este contrato é uma renovação. <Link href={`/painel/contratos/${contrato.contrato_anterior_id}`} className="font-semibold underline hover:no-underline">Ver contrato anterior</Link></span>
        </div>
      )}

      {contrato.motivo_encerramento && (
        <div className="bg-red-50 border border-red-100 text-red-900 text-sm rounded-xl px-4 py-2.5 flex items-center gap-2">
          <XCircle size={14} className="text-red-600" />
          <span>
            Encerrado em {fmtData(contrato.data_encerramento)} — motivo: <span className="font-semibold capitalize">{String(contrato.motivo_encerramento).replace(/_/g, ' ')}</span>
          </span>
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <p className="text-xs text-gray-400 mb-1 flex items-center gap-1"><Home size={11} /> IMÓVEL</p>
          <p className="font-semibold text-gray-900">{imovel?.titulo ?? '—'}</p>
          <p className="text-xs text-gray-500 mt-1">{bairro?.nome ?? ''} {imovel?.endereco_resumido && `· ${imovel.endereco_resumido}`}</p>
        </div>
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <p className="text-xs text-gray-400 mb-1 flex items-center gap-1">
            <User size={11} /> INQUILINO {contrato.inquilino_mora_no_imovel === false && <span className="text-amber-700 font-semibold">(não mora)</span>}
          </p>
          <p className="font-semibold text-gray-900">{inquilino?.nome ?? '—'}</p>
          <p className="text-xs text-gray-500 mt-1">{inquilino?.cpf_cnpj ?? ''} {inquilino?.telefone && `· ${inquilino.telefone}`}</p>
          {contrato.inquilino_mora_no_imovel === false && (
            <p className="text-[11px] text-amber-700 mt-1.5 italic">Assina o contrato, mas quem mora é alguém vinculado abaixo.</p>
          )}
        </div>
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <p className="text-xs text-gray-400 mb-1 flex items-center gap-1"><User size={11} /> PROPRIETÁRIO</p>
          <p className="font-semibold text-gray-900">{proprietario?.nome ?? '—'}</p>
          <p className="text-xs text-gray-500 mt-1">
            {proprietario?.pix_chave ? `PIX: ${proprietario.pix_chave}` : 'Sem PIX cadastrado'}
          </p>
        </div>
      </div>

      <DocsPartesContrato
        userId={acesso.userId}
        partes={[
          inquilino && { id: inquilino.id, nome: inquilino.nome, papel: 'inquilino' as const },
          proprietario && { id: proprietario.id, nome: proprietario.nome, papel: 'proprietario' as const },
          fiador && { id: fiador.id, nome: fiador.nome, papel: 'fiador' as const },
        ].filter((p): p is { id: string; nome: string; papel: 'inquilino' | 'proprietario' | 'fiador' } => !!p)}
      />

      <ReajusteSecao
        contratoId={id}
        contratoCodigo={contrato.codigo}
        valorAluguelAtual={contrato.valor_aluguel}
        iptuAtual={Number(contrato.iptu_mensal ?? 0)}
        condominioAtual={Number(contrato.condominio_mensal ?? 0)}
        dataProximoReajuste={contrato.data_proximo_reajuste}
        dataReajusteEstimada={janelaReajuste(contrato)?.data ?? null}
        jaEncerrado={['encerrado', 'rescindido'].includes(contrato.status)}
        parcelasFuturas={parcelasFuturas}
        proximaParcelaMesRef={proximaParcela?.mes_referencia ?? null}
        reajustes={reajustes}
      />

      <MoradoresSecao
        contratoId={id}
        moradores={moradores}
        pessoasDisponiveis={pessoasDisponiveis}
        inquilinoId={inquilino?.id ?? ''}
        inquilinoEhPJ={(inquilino?.cpf_cnpj?.replace(/\D/g, '').length ?? 0) === 14}
        finalidade={(contrato.finalidade ?? 'residencial') as 'residencial' | 'comercial' | 'misto'}
        garantiaTipo={contrato.garantia_tipo}
        chavesEntreguesEm={contrato.chaves_entregues_em ?? null}
        prazoTitularidadeDiasUteis={contrato.prazo_titularidade_dias_uteis ?? 10}
        seguradoraCiente={{ em: contrato.seguradora_ciente_usuario_em ?? null, obs: contrato.seguradora_ciente_usuario_obs ?? null }}
      />

      <IntervenientesSecao
        key={`int-${contrato.comissao_intermediacao_valor ?? ''}-${contrato.parceria_mostrar_pix ?? ''}`}
        contratoId={id}
        linhas={intervenientes}
        pessoas={pessoasDisponiveis}
        comissao={{
          definida: contrato.comissao_intermediacao_valor != null ? Number(contrato.comissao_intermediacao_valor) : null,
          sugerida: comissaoBase,
          vigente: docInt.snapshot?.comissao_total ?? (contrato.comissao_intermediacao_valor != null ? Number(contrato.comissao_intermediacao_valor) : comissaoBase),
          mostrarPix: !!contrato.parceria_mostrar_pix,
        }}
        trava={docInt.trava}
      />

      {repasses && (
        <div id="repasses">
          <RepassesParceiros
            contratoId={id}
            itens={repasses.calculo.itens}
            nomes={repasses.nomes}
            prazos={repasses.prazos}
            movimentos={repasses.movimentos}
            primeiroAluguel={repasses.parcela ? {
              aberto: parcelaEmAberto(repasses.parcela.status_pagamento),
              vencido: parcelaEmAberto(repasses.parcela.status_pagamento) && repasses.parcela.vencimento < new Date().toISOString().slice(0, 10),
              valor: Number(repasses.parcela.valor_total),
              recebidoParcial: emReais(recebimentoPrimeiroAluguel(repasses.parcela, repasses.movimentos).parcialCentavos),
            } : null}
          />
        </div>
      )}

      <InventarioSecao contratoId={id} itens={inventario} />

      <SeguroIncendioAviso contratoId={id} resultado={seguroIncendio} />

      <SegurosSecao
        contratoId={id}
        contratoCodigo={contrato.codigo}
        garantiaTipo={contrato.garantia_tipo}
        fianca={{
          valor: Number(contrato.valor_seguro_fianca_mensal ?? 0),
          seguradora: contrato.seguro_fianca_seguradora ?? null,
          apolice: contrato.seguro_fianca_apolice ?? null,
        }}
        incendio={{
          valor: contrato.valor_seguro_incendio_anual != null ? Number(contrato.valor_seguro_incendio_anual) : null,
          data: contrato.seguro_incendio_data ?? null,
        }}
        parcelasAbertas={lista
          .filter(p => p.status_pagamento === 'pendente' || p.status_pagamento === 'atrasado')
          .map(p => ({
            numero: p.numero, mes_referencia: p.mes_referencia,
            valor_seguro: Number(p.valor_seguro ?? 0), seguro_pago: p.status_seguro === 'pago',
          }))}
        documento={docInt.trava}
      />

      <ApolicesSecao
        contratoId={id}
        apolices={apolices}
        garantiaTipo={contrato.garantia_tipo}
        historicoIncendio={historicoIncendio}
      />

      {/* Sinistro só existe onde há seguro fiança — e onde já houve um,
          a seção continua aparecendo mesmo se a garantia mudar depois. */}
      {(contrato.garantia_tipo === 'seguro_fianca' || sinistros.length > 0) && (
        <SinistroSecao
          contratoId={id}
          sinistros={sinistros}
          seguradoraPadrao={contrato.seguro_fianca_seguradora ?? null}
        />
      )}

      <AditivosSecao
        contratoId={id}
        codigoContrato={contrato.codigo}
        aditivos={aditivosLista}
        pessoas={pessoasDisponiveis}
        assinatura={{ baseUrl: baseUrlAss, porAditivo: assinaturaAditivos }}
        originarioPadrao={originarioPadrao}
        cidadeUf={cidadeUfAditivo}
      />

      <DistratoSecao
        contratoId={id}
        codigoContrato={contrato.codigo}
        originarioPadrao={originarioPadrao}
        cidadeUf={cidadeUfAditivo}
        distrato={distrato}
        pessoas={pessoasDisponiveis}
        statusContrato={contrato.status}
        caucaoValor={Number(contrato.caucao_valor ?? 0)}
        assinatura={{
          baseUrl: baseUrlAss,
          processos: processosDistrato,
          sugestoes: [...partesAss, ...sugestoesTestemunhas(distrato?.testemunha_ids ?? null)],
        }}
      />

      <TimelineEventos eventos={eventos} />

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <p className="text-xs text-gray-400 flex items-center gap-1 mb-1"><DollarSign size={11} /> ALUGUEL</p>
          <p className="text-lg font-bold text-gray-900">{fmtBRL(contrato.valor_aluguel)}</p>
          {Number(contrato.valor_seguro_fianca_mensal ?? 0) > 0 && (
            <p className="text-xs text-gray-400">+ seguro {fmtBRL(contrato.valor_seguro_fianca_mensal)}</p>
          )}
          {encargosMensais > 0 && (
            <p className="text-xs text-gray-400">
              + encargos {fmtBRL(encargosMensais)}
              {' '}(repassados ao proprietário)
            </p>
          )}
          <p className="text-[11px] text-gray-400 mt-1.5 pt-1.5 border-t border-gray-50">
            Taxa {contrato.taxa_admin_tipo === 'fixo'
              ? `${fmtBRL(contrato.taxa_admin_valor)} fixos`
              : `de ${Number(contrato.taxa_admin_valor)}% sobre ${BASE_COMISSAO_LABEL[baseComissao].toLowerCase()}`}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <p className="text-xs text-gray-400 flex items-center gap-1 mb-1"><Shield size={11} /> GARANTIA</p>
          <p className="text-sm font-semibold text-gray-900">{GARANTIA_LABEL[contrato.garantia_tipo]}</p>
          <p className="text-xs text-gray-400 mt-0.5">
            {contrato.garantia_tipo === 'fiador' && (fiador?.nome ?? '—')}
            {contrato.garantia_tipo === 'caucao' && fmtBRL(contrato.caucao_valor)}
            {contrato.garantia_tipo === 'seguro_fianca' && contrato.seguro_fianca_seguradora}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <p className="text-xs text-gray-400 flex items-center gap-1 mb-1"><Calendar size={11} /> PERÍODO</p>
          <p className="text-sm font-semibold text-gray-900">{contrato.duracao_meses} meses</p>
          <p className="text-xs text-gray-400 mt-0.5">{fmtData(contrato.data_inicio)} → {fmtData(contrato.data_termino)}</p>
        </div>
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <p className="text-xs text-gray-400 flex items-center gap-1 mb-1"><Calendar size={11} /> VENCIMENTO</p>
          <p className="text-sm font-semibold text-gray-900">Dia {contrato.dia_vencimento}</p>
          <p className="text-xs text-gray-400 mt-0.5 capitalize">{contrato.forma_pagamento}</p>
          {contrato.pagamento_antecipado && (
            <a
              href={`/api/recibos/contrato/${contrato.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-violet-700 hover:text-violet-800"
            >
              💰 Pago à vista · recibo consolidado
            </a>
          )}
        </div>
      </div>

      {/* Parcelas */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between gap-3 flex-wrap">
          <h2 className="text-sm font-semibold text-gray-900">Parcelas ({lista.length})</h2>
          <div className="flex items-center gap-3">
            {contrato.pagamento_antecipado && parcelasAbertas.length > 0 && (
              <QuitarAVista
                parcelaIdsAbertas={parcelasAbertas.map(p => p.id)}
                valorAberto={valorAbertoTotal}
                dataSugerida={dataSugeridaAVista}
              />
            )}
            {parcelasNegociaveis.length > 0 && (
              <AcordoQuitacao
                contratoId={id}
                parcelasAbertas={parcelasNegociaveis}
                base={(contrato.taxa_admin_base ?? 'aluguel') as BaseComissao}
                encerrado={['encerrado', 'rescindido'].includes(contrato.status)}
              />
            )}
            <p className="text-[11px] text-gray-400">Clique nos ícones para marcar/desmarcar</p>
          </div>
        </div>
        <AcordosFeitos acordos={acordos} />
        <div className="max-h-[600px] overflow-y-auto overflow-x-auto">
          <table className="w-full text-sm min-w-[700px]">
            <thead className="bg-gray-50 sticky top-0 z-10">
              <tr className="text-left text-xs font-semibold text-gray-500">
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">Cód. boleto</th>
                <th className="px-3 py-2">Vencimento</th>
                <th className="px-3 py-2 text-right">Boleto</th>
                {mostrarColunaSeguro && <th className="px-3 py-2 text-right" title="Seguro fiança cobrado dentro do boleto">Seguro fiança</th>}
                <th className="px-3 py-2 text-right">Comissão</th>
                <th className="px-3 py-2 text-right">Repasse</th>
                <th className="px-2 py-2 text-center" title="Pagamento">Pgto</th>
                <th className="px-2 py-2 text-center" title="Repasse ao proprietário">Repasse</th>
                <th className="px-2 py-2 text-center" title="Seguro fiança">Seg.</th>
                <th className="px-2 py-2 text-center" title="Boleto enviado">Bol.</th>
                <th className="px-2 py-2 text-center" title="Recibo em PDF">Rec.</th>
              </tr>
            </thead>
            <tbody>
              {lista.map(p => (
                <ParcelaRow
                  key={p.id}
                  parcela={p as unknown as Parcela}
                  codigoContrato={contrato.codigo}
                  sinistroAberto={sinistroAberto}
                  mostrarSeguro={mostrarColunaSeguro}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {contrato.observacoes && (
        <div className="bg-amber-50 border border-amber-100 rounded-2xl p-4">
          <p className="text-xs font-semibold text-amber-700 mb-1">Observações</p>
          <p className="text-sm text-amber-900 whitespace-pre-wrap">{contrato.observacoes}</p>
        </div>
      )}

      <BotaoExcluirContrato contratoId={id} contratoCodigo={contrato.codigo} />
    </div>
  )
}
