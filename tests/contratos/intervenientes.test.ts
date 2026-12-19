// Intervenientes anuentes e partilha da comissão. Dados fictícios.
//
// As regras que dependem do banco (RLS, duplicidade, posse) vivem na
// migration crm_v110 e em contratos/[id]/actions-intervenientes.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  calcularRepasses, cnpjValido, comissaoSugerida, cpfValido, dadosDoCadastro, lerCreci, normalizarInterveniente, papelAssinatura, partilhar,
  processoPodeConcluir, statusAssinatura, validarInterveniente, verificarIntervenientes,
  type DocumentoIntervenientes, type IntervenienteDoc, type IntervenienteInput, type MovimentoComissao, type ParcelaBase,
} from '@/lib/contratos/intervenientes'
import { clausulaParceria, clausulaQualificacao, qualificacaoInterveniente } from '@/lib/contratos/intervenientes-clausulas'
import { documentoVigente, fotografarIntervenientes, situacaoDocumento } from '@/lib/contratos/intervenientes-dados'
import { automaticasVigentes, indiceDoFim } from '@/lib/contratos/documento-textos'
import { ContratoDocument, type ContratoPDFData } from '@/lib/crm/contrato-pdf'

const React = createRequire(import.meta.url)('react') as typeof import('react')

const pf = (p: Partial<IntervenienteDoc> = {}): IntervenienteDoc => ({
  id: 'a', tipo_pessoa: 'pf', nome: 'Parceiro Um', nome_fantasia: null, cpf_cnpj: '52998224725', rg: null,
  creci: '1234', creci_uf: 'MT', representante_nome: null, representante_cpf: null,
  participacao: 'corretor_parceiro', participacao_descricao: null, participa_comissao: true, comissao_percentual: 25,
  prazo_repasse_dias_uteis: 5, pix_tipo: null, pix_chave: null, beneficiario_nome: null, beneficiario_documento: null, ...p,
})
const pj = (p: Partial<IntervenienteDoc> = {}) => pf({
  id: 'b', tipo_pessoa: 'pj', nome: 'Parceira Teste Ltda', cpf_cnpj: '11222333000181', participacao: 'imobiliaria_parceira',
  representante_nome: 'Rita Representante', representante_cpf: '11144477735', ...p,
})
const doc = (itens: IntervenienteDoc[], p: Partial<DocumentoIntervenientes> = {}): DocumentoIntervenientes =>
  ({ versao: 1, comissao_total: 1800, mostrar_pix: false, itens, ...p })
const entrada = (p: Partial<IntervenienteInput> = {}) => normalizarInterveniente({
  tipo_pessoa: 'pf', nome: 'Parceiro Um', cpf_cnpj: '529.982.247-25', participacao: 'corretor_parceiro',
  assinatura_obrigatoria: true, participa_comissao: false, comissao_percentual: 0, ...p,
})
const parcela = (p: Partial<ParcelaBase> = {}): ParcelaBase =>
  ({ status_pagamento: 'pendente', valor_total: 2000, valor_pago: null, data_pagamento: null, ...p })
const mov = (p: Partial<MovimentoComissao> & { id: string }): MovimentoComissao =>
  ({ tipo: 'repasse', interveniente_id: 'a', valor: 0, data: '2026-12-10', estorna_id: null, ...p })
const DOIS = [{ id: 'a', percentual: 25 }, { id: 'b', percentual: 25 }]

// ── Contrato sem, com um e com vários ──
test('sem intervenientes: nenhuma cláusula e nenhum item no checklist', () => {
  for (const d of [null, doc([])]) {
    assert.equal(clausulaQualificacao(d), null)
    assert.equal(clausulaParceria(d, 'Adm'), null)
    assert.deepEqual(verificarIntervenientes(d), [])
  }
})

test('um interveniente: qualificação da especificação', () => {
  assert.equal(qualificacaoInterveniente(pf()),
    'INTERVENIENTE ANUENTE: Parceiro Um, corretor(a) de imóveis, inscrito(a) no CPF nº 529.982.247-25, CRECI-MT nº 1234, doravante denominado(a) CORRETOR(A) PARCEIRO(A).')
  assert.equal(clausulaQualificacao(doc([pf()]))?.titulo, 'Do interveniente anuente')
})

test('PJ: representante na qualificação, e campo em branco some da frase', () => {
  assert.equal(qualificacaoInterveniente(pj()),
    'INTERVENIENTE ANUENTE: Parceira Teste Ltda, pessoa jurídica de direito privado, inscrita no CNPJ nº 11.222.333/0001-81, CRECI-MT nº 1234, neste ato representada por Rita Representante, inscrito(a) no CPF nº 111.444.777-35, doravante denominada IMOBILIÁRIA PARCEIRA.')
  const seco = qualificacaoInterveniente(pj({ creci: null, creci_uf: null }))
  assert.doesNotMatch(seco, /CRECI|null|undefined|, ,|\{\{|\[/)
})

test('vários: todos na qualificação, na ordem', () => {
  const corpo = clausulaQualificacao(doc([pf(), pj(), pf({ id: 'c', nome: 'Terceiro', participacao: 'anuente' })]))!.corpo
  assert.equal(corpo.match(/INTERVENIENTE ANUENTE: /g)?.length, 3)
  assert.ok(corpo.indexOf('Parceiro Um') < corpo.indexOf('Parceira Teste') && corpo.indexOf('Parceira Teste') < corpo.indexOf('Terceiro'))
})

test('sem participação financeira: qualifica, mas não há cláusula de parceria', () => {
  const d = doc([pf({ participa_comissao: false, comissao_percentual: 0 })])
  assert.ok(clausulaQualificacao(d))
  assert.equal(clausulaParceria(d, 'Adm'), null)
})

// ── Validação ──
test('CPF, CNPJ e participação', () => {
  assert.ok(cpfValido('529.982.247-25') && !cpfValido('529.982.247-26') && !cpfValido('11111111111'))
  assert.ok(cnpjValido('11.222.333/0001-81') && !cnpjValido('11222333000182'))
  assert.equal(validarInterveniente(entrada()), null)
  assert.equal(validarInterveniente(entrada({ creci: '12' })), null)
  assert.match(validarInterveniente(entrada({ participacao: 'imobiliaria_parceira' }))!, /pessoa jurídica/)
  assert.match(validarInterveniente(entrada({ participacao: 'outro' }))!, /Descreva/)
  assert.match(validarInterveniente(entrada({ tipo_pessoa: 'pj', cpf_cnpj: '11222333000181' }))!, /representante/)
})

test('CRECI aceita a UF junto do número, e ela não é obrigatória', () => {
  for (const [txt, uf, esperado] of [
    ['12130-F/MT', '', ['12130-F', 'MT']], ['CRECI-MT 12130', '', ['12130', 'MT']], ['CRECI/SP nº 12.130-F', '', ['12.130-F', 'SP']],
    ['go 55', '', ['55', 'GO']], ['12130-F', '', ['12130-F', null]], ['14137-J', 'mt', ['14137-J', 'MT']],
    ['55 SP', 'MT', ['55', 'MT']], ['', 'MT', [null, null]], ['CRECI', '', [null, null]],
  ] as const) {
    const r = lerCreci(txt, uf)
    assert.deepEqual([r.creci, r.creci_uf], esperado, txt)
  }
  assert.equal(lerCreci('CRECI-MT 12130-F').creci, lerCreci('12130-F/MT').creci)
})

test('cadastro preenche CRECI e Pix, e o último contrato completa o resto', () => {
  const p = {
    id: 'p', nome: 'Parceiro Um', cpf_cnpj: '529.982.247-25', rg: null, nome_fantasia: null, email: 'a@b.co', telefone: null,
    whatsapp: '65999990000', creci: '1234/MT', creci_uf: null, pix_tipo: 'cpf', pix_chave: '529.982.247-25',
  }
  const d = dadosDoCadastro(p, null)
  assert.deepEqual([d.creci, d.creci_uf, d.pix_chave, d.beneficiario_documento, d.telefone], ['1234', 'MT', '52998224725', '52998224725', '65999990000'])
  // Pronto para salvar sem digitar nada além do percentual e do prazo.
  assert.equal(validarInterveniente(normalizarInterveniente({
    ...d, assinatura_obrigatoria: true, participa_comissao: true, comissao_percentual: 25, prazo_repasse_dias_uteis: 5,
  } as IntervenienteInput)), null)
  // Chave inválida ou de outro documento não é aproveitada.
  assert.equal(dadosDoCadastro({ ...p, pix_chave: '111' }, null).pix_chave, undefined)
  assert.equal(dadosDoCadastro({ ...p, pix_tipo: 'cnpj', pix_chave: '11222333000181' }, null).pix_chave, undefined)
  const u = dadosDoCadastro({ ...p, cpf_cnpj: '11222333000181', creci: null }, { creci: '99', creci_uf: 'MT', representante_nome: 'Rita', representante_cpf: '11144477735', prazo_repasse_dias_uteis: 3 })
  assert.deepEqual([u.tipo_pessoa, u.creci, u.representante_nome, u.prazo_repasse_dias_uteis], ['pj', '99', 'Rita', 3])
  assert.ok(!('comissao_percentual' in u) && !('beneficiario_autorizado' in u))
})

test('corretor PF recebe em Pix CNPJ só com autorização expressa', () => {
  const base = {
    participa_comissao: true, comissao_percentual: 25, prazo_repasse_dias_uteis: 5, pix_tipo: 'cnpj' as const,
    pix_chave: '11.222.333/0001-81', beneficiario_nome: 'Parceira Teste Ltda', beneficiario_documento: '11.222.333/0001-81',
  }
  assert.match(validarInterveniente(entrada(base))!, /autorizou expressamente/)
  assert.equal(validarInterveniente(entrada({ ...base, beneficiario_autorizado: true })), null)
  assert.match(validarInterveniente(entrada({ ...base, pix_chave: '11444777000161', beneficiario_autorizado: true }))!, /diferente do beneficiário/)
  const texto = clausulaParceria(doc([pf({ pix_tipo: 'cnpj', pix_chave: '11222333000181', beneficiario_nome: 'Parceira Teste Ltda', beneficiario_documento: '11222333000181' })], { mostrar_pix: true }), 'Adm')!.corpo
  assert.match(texto, /Pix \(CNPJ\) 11\.222\.333\/0001-81, em favor de Parceira Teste Ltda.*autorização expressa/)
})

// ── Partilha ──
test('50/25/25 sobre R$ 1.800,00', () => {
  const p = partilhar(180000, DOIS)
  assert.deepEqual(p.cotas.map(c => c.centavos), [45000, 45000])
  assert.deepEqual(p.administradora, { percentual: 50, centavos: 90000 })
  const texto = clausulaParceria(doc([pf(), pj()]), 'Adm Teste')!.corpo
  assert.match(texto, /comissão total de R\$ 1\.800,00 \(/)
  assert.equal(texto.match(/25%, equivalentes a R\$ 450,00 \(quatrocentos e cinquenta reais\)/g)?.length, 2)
  assert.match(texto, /ADMINISTRADORA: 50%, equivalentes a R\$ 900,00/)
})

test('a soma fecha no centavo com percentuais quebrados', () => {
  for (const total of [1, 99, 100, 33333, 180001, 99999999]) {
    for (const ps of [[33.33, 33.33, 33.34], [12.5, 7.77], [0.01], [100], [33.33, 33.33]]) {
      const p = partilhar(total, ps.map((percentual, i) => ({ id: String(i), percentual })))
      assert.equal(p.erro, null)
      assert.equal(p.cotas.reduce((s, c) => s + c.centavos, p.administradora.centavos), total)
      assert.ok([...p.cotas, p.administradora].every(c => c.centavos >= 0 && Number.isInteger(c.centavos)))
    }
  }
})

test('acima de 100% e negativo são recusados e travam o PDF', () => {
  assert.match(partilhar(1000, [{ id: 'a', percentual: 60 }, { id: 'b', percentual: 40.01 }]).erro!, /100,01%/)
  assert.match(partilhar(1000, [{ id: 'a', percentual: -1 }]).erro!, /negativo/)
  const d = doc([pf({ comissao_percentual: 60 }), pj({ comissao_percentual: 50 })])
  assert.equal(clausulaParceria(d, 'Adm'), null)
  assert.ok(verificarIntervenientes(d).some(i => i.severidade === 'block'))
})

test('a base é só o aluguel', () => {
  const c = { valor_aluguel: 1800, taxa_admin_tipo: 'percentual', taxa_admin_valor: 10, primeira_parcela_cheia: true }
  assert.equal(comissaoSugerida(c), 1800)
  assert.equal(comissaoSugerida({ ...c, primeira_parcela_cheia: false }), 180)
})

// ── Repasse ──
test('1º aluguel inadimplente: nada disponível', () => {
  for (const status_pagamento of ['pendente', 'atrasado', 'cancelada']) {
    const r = calcularRepasses({ totalCentavos: 180000, participantes: DOIS, parcela: parcela({ status_pagamento }), movimentos: [] })
    assert.ok(r.itens.every(i => i.disponivelCentavos === 0 && i.situacao === 'aguardando' && i.previstoCentavos === 45000))
  }
})

test('recebimento parcial libera na proporção; quitado, não soma duas vezes', () => {
  const movimentos = [mov({ id: 'r', tipo: 'recebimento_parcial', interveniente_id: null, valor: 1000 })]
  const meio = calcularRepasses({ totalCentavos: 180000, participantes: DOIS, parcela: parcela({ status_pagamento: 'atrasado' }), movimentos })
  assert.deepEqual(meio.itens.map(i => i.disponivelCentavos), [22500, 22500])
  const cheio = calcularRepasses({
    totalCentavos: 180000, participantes: DOIS, movimentos,
    parcela: parcela({ status_pagamento: 'pago', valor_pago: 2000, data_pagamento: '2026-12-15' }),
  })
  assert.deepEqual(cheio.itens.map(i => [i.disponivelCentavos, i.recebidoEm]), [[45000, '2026-12-15'], [45000, '2026-12-15']])
})

test('repasse: parcial, pago, estornado e cancelado', () => {
  const paga = parcela({ status_pagamento: 'pago', valor_pago: 2000, data_pagamento: '2026-12-15' })
  const um = (movimentos: MovimentoComissao[], cancelado = false) =>
    calcularRepasses({ totalCentavos: 180000, participantes: [{ id: 'a', percentual: 25, cancelado }], parcela: paga, movimentos }).itens[0]
  assert.equal(um([]).situacao, 'disponivel')
  assert.deepEqual([um([mov({ id: '1', valor: 200 })]).situacao, um([mov({ id: '1', valor: 200 })]).saldoCentavos], ['parcial', 25000])
  assert.equal(um([mov({ id: '1', valor: 450 })]).situacao, 'pago')
  const est = um([mov({ id: '1', valor: 450 }), mov({ id: '2', tipo: 'estorno', valor: 450, estorna_id: '1' })])
  assert.deepEqual([est.situacao, est.disponivelCentavos], ['estornado', 45000])
  assert.deepEqual([um([], true).situacao, um([], true).disponivelCentavos], ['cancelado', 0])
})

// ── Assinatura ──
test('facultativo não segura a conclusão; obrigatório que recusa segura', () => {
  assert.ok(processoPodeConcluir([{ status: 'assinado' }, { status: 'pendente', obrigatorio: false }, { status: 'recusado', obrigatorio: false }]))
  assert.ok(!processoPodeConcluir([{ status: 'assinado' }, { status: 'recusado', obrigatorio: true }]))
  assert.ok(!processoPodeConcluir([{ status: 'assinado' }, { status: 'pendente' }]))
  assert.equal(statusAssinatura({ status: 'pendente' }, 'cancelado'), 'cancelado')
  assert.equal(statusAssinatura({ status: 'pendente', convite_enviado_em: 'x', visualizado_em: 'y' }, 'enviado'), 'visualizado')
  assert.doesNotMatch(papelAssinatura(pf()), /locat|locador|fiador|testemunha/i)
})

// ── Cláusula própria ──
test('cláusula de parceria escrita à mão não é duplicada', () => {
  const autos = [{ origem: 'intervenientes' }, { origem: 'parceria_intermediacao' }]
  const propria = { titulo: 'Da parceria de intermediação', corpo: 'Texto combinado.' }
  assert.deepEqual(automaticasVigentes([propria], autos).map(a => a.origem), ['intervenientes'])
  assert.equal(automaticasVigentes([{ titulo: 'Do foro', corpo: 'x' }], autos).length, 2)
  assert.equal(indiceDoFim([{ titulo: 'Das partes' }, { titulo: 'Do foro' }]), 1)
})

// ── PDF ──
interface No { tipo: string; props: Record<string, unknown>; filhos: Array<No | string> }
function expandir(n: unknown): Array<No | string> {
  if (n == null || typeof n === 'boolean') return []
  if (typeof n === 'string' || typeof n === 'number') return [String(n)]
  if (Array.isArray(n)) return n.flatMap(expandir)
  const el = n as React.ReactElement<Record<string, unknown>>
  if (el.type === React.Fragment) return expandir(el.props.children)
  if (typeof el.type === 'function') return expandir((el.type as (p: unknown) => unknown)(el.props))
  const { children, ...props } = el.props
  return [{ tipo: String(el.type), props, filhos: expandir(children) }]
}
const textoDe = (n: No | string): string => typeof n === 'string' ? n : n.filhos.map(textoDe).join('')
const todos = (nos: Array<No | string>, f: (n: No) => boolean): No[] =>
  nos.flatMap(n => typeof n === 'string' ? [] : [...(f(n) ? [n] : []), ...todos(n.filhos, f)])

function dadosPdf(p: Partial<ContratoPDFData> = {}): ContratoPDFData {
  return {
    codigo: 'TESTE', data_assinatura: '2026-12-01', incluir_capa: true, layout: 'v2',
    resumo_capa: { aluguel_str: 'R$ 2.000,00', prazo_str: '30 meses', inicio_str: '', termino_str: '', garantia_str: '', imovel_endereco: '', imovel_descricao: '' },
    anunciante_nome: 'ADM TESTE', anunciante_razao_social: 'ADM TESTE LTDA', anunciante_cnpj: null, anunciante_creci: null,
    anunciante_creci_juridico: null, anunciante_logo_url: null, anunciante_endereco: null, anunciante_cidade_uf: 'Cuiabá-MT',
    locador_nome: 'LOCADORA TESTE', locador_cpf: null, tem_administracao: true, admin_responsavel_nome: 'ADM TESTE', admin_responsavel_creci: null,
    locatario_nome: 'LOCATARIO TESTE', locatario_cpf: null, conjuge_nome: null, conjuge_cpf: null, moradores_adicionais: [],
    fiador_nome: 'FIADOR TESTE', fiador_cpf: null, testemunhas: [], clausulas_seguradora_texto: null,
    clausulas: [{ numero: 1, titulo: 'Das partes', corpo: 'Texto.' }], quadro_entrada: [],
    tabela_12_meses: { colunas: { iptu: false, condominio: false, seguro: false }, antecipado: false, total_antecipado: '', linhas: [] },
    termo_chaves: { endereco_imovel: '', data_entrega: '', qtd_chaves: 0, qtd_controles: 0, qtd_tags: 0, recebedores: [] },
    ...p,
  } as ContratoPDFData
}
const INTERV = [
  { id: 'a', papel: papelAssinatura(pf()), participacao: 'Corretor parceiro', nome: 'PARCEIRO UM', documento: '529.982.247-25', representante: null, creci: 'CRECI-MT: 1234' },
  { id: 'b', papel: papelAssinatura(pj()), participacao: 'Imobiliária parceira', nome: 'PARCEIRA LTDA', documento: '11.222.333/0001-81', representante: { nome: 'RITA', cpf: '111.444.777-35' }, creci: null },
]
const blocosTestemunha = (a: Array<No | string>) => todos(a, n => n.tipo === 'TEXT' && /^TESTEMUNHA/i.test(textoDe(n))).length

test('PDF: blocos próprios, indivisíveis, entre o fiador e as testemunhas', () => {
  const sem = expandir(ContratoDocument({ data: dadosPdf() }))
  const com = expandir(ContratoDocument({ data: dadosPdf({ intervenientes: INTERV }) }))
  const blocos = todos(com, n => n.tipo === 'VIEW' && n.props.wrap === false && textoDe(n).startsWith('INTERVENIENTE ANUENTE — '))
  assert.equal(blocos.length, 2)
  assert.match(textoDe(blocos[0]), /PARCEIRO UM.*529\.982\.247-25.*CRECI-MT: 1234/)
  assert.match(textoDe(blocos[1]), /Representada por RITA/)
  const t = com.map(textoDe).join('')
  const i = t.indexOf('INTERVENIENTE ANUENTE — ')
  assert.ok(t.lastIndexOf('FIADOR TESTE', i) > 0 && t.slice(i).search(/TESTEMUNHA/i) > 0)
  // Testemunhas continuam as mesmas, e sem interveniente não sobra rastro.
  assert.ok(blocosTestemunha(sem) > 0)
  assert.equal(blocosTestemunha(com), blocosTestemunha(sem))
  assert.doesNotMatch(sem.map(textoDe).join(''), /interveniente/i)
  assert.deepEqual(expandir(ContratoDocument({ data: dadosPdf({ intervenientes: [] }) })), sem)
})

test('PDF: assinatura do interveniente não cai na linha de outra parte', () => {
  const img = (a: Array<No | string>) => todos(a, n => n.tipo === 'IMAGE').map(n => n.props.src)
  const a = expandir(ContratoDocument({
    data: dadosPdf({
      intervenientes: INTERV, locatario_nome: 'MESMO NOME',
      assinaturas_partes: [{ papel: papelAssinatura(pf()), nome: 'MESMO NOME', imagem: 'data:x', interveniente_id: 'a' }],
    }),
  }))
  assert.deepEqual(img(a), ['data:x'])
  const bloco = todos(a, n => n.tipo === 'VIEW' && n.props.wrap === false && textoDe(n).startsWith('INTERVENIENTE ANUENTE — CORRETOR'))[0]
  assert.equal(img([bloco]).length, 1)
})

// ── Rascunho, enviado e contratos antigos ──
type Linha = Record<string, unknown>
function bancoFalso(tabelas: Record<string, Linha[]>, falha?: string): SupabaseClient {
  const from = (t: string) => {
    const filtros: Array<(l: Linha) => boolean> = []
    let patch: Linha | null = null
    const rodar = () => {
      if (falha === t) return { data: null, count: null, error: { message: 'x' } }
      const linhas = (tabelas[t] ?? []).filter(l => filtros.every(f => f(l)))
      if (patch) for (const l of linhas) Object.assign(l, patch)
      return { data: linhas, count: linhas.length, error: null }
    }
    const filtrar = (f: (l: Linha) => boolean) => { filtros.push(f); return q }
    const q: Record<string, unknown> = {
      select: () => q,
      order: () => q,
      update: (p: Linha) => { patch = p; return q },
      eq: (k: string, v: unknown) => filtrar(l => l[k] === v),
      neq: (k: string, v: unknown) => filtrar(l => l[k] !== v),
      is: (k: string, v: unknown) => filtrar(l => (l[k] ?? null) === v),
      in: (k: string, v: unknown[]) => filtrar(l => v.includes(l[k])),
      maybeSingle: async () => { const r = rodar(); return { ...r, data: r.data?.[0] ?? null } },
      then: (ok: (r: unknown) => unknown) => Promise.resolve(rodar()).then(ok),
    }
    return q
  }
  return { from } as unknown as SupabaseClient
}
const tabelas = (status: string, snapshot: DocumentoIntervenientes | null) => ({
  contratos_locacao: [{ id: 'c', valor_aluguel: 1800, taxa_admin_tipo: 'percentual', taxa_admin_valor: 10, primeira_parcela_cheia: true, comissao_intermediacao_valor: null, parceria_mostrar_pix: false }] as Linha[],
  contrato_geracoes: [{ id: 'g', contrato_id: 'c', status, intervenientes_snapshot: snapshot }] as Linha[],
  contrato_assinaturas: [] as Linha[],
  contrato_intervenientes: [{ ...pf({ pix_tipo: 'cpf', pix_chave: '52998224725' }), contrato_id: 'c', removido_em: null }] as Linha[],
})

test('rascunho acompanha o cadastro; enviado fica com a foto', async () => {
  const t = tabelas('rascunho', null)
  const sb = bancoFalso(t)
  t.contrato_intervenientes[0].nome = 'Nome Corrigido'
  assert.equal((await documentoVigente(sb, 'c'))?.itens[0].nome, 'Nome Corrigido')
  assert.equal((await documentoVigente(sb, 'c'))?.itens[0].pix_chave, null, 'Pix oculto não viaja no documento')

  assert.equal(await fotografarIntervenientes(sb, 'g', 'c', await situacaoDocumento(sb, 'c')), null)
  t.contrato_assinaturas.push({ contrato_id: 'g', tipo_contrato: 'locacao', status: 'enviado' })
  t.contrato_intervenientes[0].nome = 'Mudou Depois'
  assert.equal((await documentoVigente(sb, 'c'))?.itens[0].nome, 'Nome Corrigido')

  // Outra geração do mesmo contrato travado recebe a mesma foto.
  t.contrato_geracoes.push({ id: 'g2', contrato_id: 'c', status: 'rascunho', intervenientes_snapshot: null })
  await fotografarIntervenientes(sb, 'g2', 'c', await situacaoDocumento(sb, 'c'))
  assert.equal((t.contrato_geracoes[1].intervenientes_snapshot as DocumentoIntervenientes).itens[0].nome, 'Nome Corrigido')
})

test('contrato antigo assinado, sem foto, continua sem intervenientes', async () => {
  assert.equal(await documentoVigente(bancoFalso(tabelas('assinado', null)), 'c'), null)
})

test('falha de leitura não vira contrato sem intervenientes', async () => {
  const sb = bancoFalso(tabelas('rascunho', null), 'contrato_intervenientes')
  assert.match((await fotografarIntervenientes(sb, 'g', 'c', { trava: null, geracaoId: 'g', snapshot: null }))!, /Não consegui/)
})
