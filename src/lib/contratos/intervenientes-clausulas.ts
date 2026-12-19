/**
 * Cláusulas automáticas dos intervenientes anuentes: a qualificação (junto
 * das partes) e a partilha da comissão. Só entra o que está preenchido: dado
 * em branco some da frase, sem marcador nem espaço vazio.
 */
import { formatarBRL, maskTelefone } from '@/lib/formatters'
import { valorPorExtenso } from '@/lib/extenso'
import {
  emCentavos, emReais, formatarDocumento, formatarPercentual, partilhar, soDigitos, textoCreci, TIPOS_PIX,
  type DocumentoIntervenientes, type IntervenienteDoc,
} from './intervenientes'

const ORDINAIS = ['primeiro', 'segundo', 'terceiro', 'quarto', 'quinto', 'sexto', 'sétimo', 'oitavo']

/** Nome pelo qual o contrato passa a chamar o interveniente. */
export function denominacao(i: IntervenienteDoc): string {
  const pj = i.tipo_pessoa === 'pj'
  switch (i.participacao) {
    case 'corretor_parceiro': return pj ? 'CORRETORA PARCEIRA' : 'CORRETOR(A) PARCEIRO(A)'
    case 'imobiliaria_parceira': return 'IMOBILIÁRIA PARCEIRA'
    case 'representante_legal': return 'REPRESENTANTE LEGAL'
    case 'outro': return (i.participacao_descricao?.trim() || 'INTERVENIENTE ANUENTE').toUpperCase()
    default: return 'ANUENTE'
  }
}

export function qualificacaoInterveniente(i: IntervenienteDoc): string {
  const creci = textoCreci(i.creci, i.creci_uf)
  if (i.tipo_pessoa === 'pj') {
    const partes = [
      i.nome,
      i.nome_fantasia && i.nome_fantasia.toLowerCase() !== i.nome.toLowerCase() ? `nome fantasia ${i.nome_fantasia}` : null,
      'pessoa jurídica de direito privado',
      `inscrita no CNPJ nº ${formatarDocumento(i.cpf_cnpj)}`,
      creci,
      i.representante_nome ? `neste ato representada por ${i.representante_nome}` : null,
      i.representante_nome && i.representante_cpf ? `inscrito(a) no CPF nº ${formatarDocumento(i.representante_cpf)}` : null,
    ].filter(Boolean)
    return `INTERVENIENTE ANUENTE: ${partes.join(', ')}, doravante denominada ${denominacao(i)}.`
  }
  const partes = [
    i.nome,
    i.participacao === 'corretor_parceiro' ? 'corretor(a) de imóveis' : null,
    i.rg ? `portador(a) do RG nº ${i.rg}` : null,
    `inscrito(a) no CPF nº ${formatarDocumento(i.cpf_cnpj)}`,
    creci,
  ].filter(Boolean)
  return `INTERVENIENTE ANUENTE: ${partes.join(', ')}, doravante denominado(a) ${denominacao(i)}.`
}

export function clausulaQualificacao(doc: DocumentoIntervenientes | null): { titulo: string; corpo: string } | null {
  const itens = doc?.itens ?? []
  if (itens.length === 0) return null
  const plural = itens.length > 1
  return {
    titulo: plural ? 'Dos intervenientes anuentes' : 'Do interveniente anuente',
    corpo: [
      ...itens.map(qualificacaoInterveniente),
      plural
        ? 'Parágrafo único. Os INTERVENIENTES ANUENTES comparecem para ciência e anuência do que lhes diz respeito neste contrato. O comparecimento não lhes atribui a condição de LOCADOR, LOCATÁRIO, FIADOR, garantidor ou testemunha, nem responsabilidade pelas obrigações da locação.'
        : 'Parágrafo único. O INTERVENIENTE ANUENTE comparece para ciência e anuência do que lhe diz respeito neste contrato. O comparecimento não lhe atribui a condição de LOCADOR, LOCATÁRIO, FIADOR, garantidor ou testemunha, nem responsabilidade pelas obrigações da locação.',
    ].join('\n\n'),
  }
}

const valorTexto = (centavos: number): string =>
  `${formatarBRL(emReais(centavos)).replace(/\s/g, ' ')} (${valorPorExtenso(emReais(centavos)).toLowerCase()})`

function dadosPix(i: IntervenienteDoc): string | null {
  if (!i.pix_chave || !i.pix_tipo) return null
  const chave = i.pix_tipo === 'cpf' || i.pix_tipo === 'cnpj' ? formatarDocumento(i.pix_chave)
    : i.pix_tipo === 'telefone' ? maskTelefone(i.pix_chave)
    : i.pix_chave
  const tipo = TIPOS_PIX.find(t => t.valor === i.pix_tipo)?.label ?? 'Pix'
  const doc = soDigitos(i.beneficiario_documento)
  const favorecido = i.beneficiario_nome
    ? `, em favor de ${i.beneficiario_nome}${doc ? `, ${doc.length === 14 ? 'CNPJ' : 'CPF'} nº ${formatarDocumento(doc)}` : ''}`
    : ''
  const terceiro = doc && doc !== soDigitos(i.cpf_cnpj) ? ', com autorização expressa do parceiro' : ''
  return `${i.nome}: chave Pix (${tipo}) ${chave}${favorecido}${terceiro}`
}

const prazoTexto = (d: number): string =>
  d === 0 ? 'no mesmo dia do recebimento' : `em até ${d} ${d === 1 ? 'dia útil' : 'dias úteis'} do recebimento`

/**
 * Só existe com participação financeira, total definido e soma válida.
 * `administradora`: nome da imobiliária que fica com o restante.
 */
export function clausulaParceria(
  doc: DocumentoIntervenientes | null, administradora: string | null,
): { titulo: string; corpo: string } | null {
  const itens = (doc?.itens ?? []).filter(i => i.participa_comissao && i.comissao_percentual > 0)
  if (!doc || itens.length === 0) return null
  const p = partilhar(emCentavos(doc.comissao_total), itens.map(i => ({ id: i.id, percentual: i.comissao_percentual })))
  if (p.erro || p.totalCentavos <= 0) return null

  const nomeAdm = administradora?.replace(/[<>{}]/g, '').trim()
  const cota = (i: IntervenienteDoc, k: number) => {
    const c = p.cotas[k]
    const prazo = i.prazo_repasse_dias_uteis
    return `${i.nome}, ${denominacao(i)}: ${formatarPercentual(c.percentual)}, equivalentes a ${valorTexto(c.centavos)}${prazo != null ? `, com repasse ${prazoTexto(prazo)}` : ''}`
  }
  const doAdm = p.administradora.centavos > 0
    ? `${formatarPercentual(p.administradora.percentual)}, equivalentes a ${valorTexto(p.administradora.centavos)}`
    : 'sem parcela nesta comissão'
  const pix = doc.mostrar_pix ? itens.map(dadosPix).filter((x): x is string => !!x) : []

  const paragrafos = [
    `A comissão de intermediação é dividida da seguinte forma: ${itens.map(cota).join('; ')}; ADMINISTRADORA: ${doAdm}.`,
    'O repasse aos parceiros depende do efetivo recebimento do primeiro aluguel pela ADMINISTRADORA, e o prazo de cada repasse conta da data desse recebimento.',
    `O pagamento será feito por Pix${pix.length > 0 ? `, com os seguintes dados: ${pix.join('; ')}` : ', na chave indicada por cada parceiro e registrada com a ADMINISTRADORA'}. O comprovante da transferência vale como recibo.`,
    'Recebido o primeiro aluguel em partes, cada parceiro receberá na proporção do valor efetivamente recebido, e o restante conforme os recebimentos seguintes.',
    'Não recebido o primeiro aluguel, nenhum valor é devido aos parceiros enquanto durar a inadimplência, e a ADMINISTRADORA não é obrigada a adiantá-lo com recursos próprios.',
    'A divisão recai somente sobre a comissão de intermediação. Não a integram seguro fiança, seguro incêndio, multas, juros, tributos, taxas de condomínio e demais encargos.',
    'A administração da locação cabe exclusivamente à ADMINISTRADORA. Os parceiros não participam das taxas futuras de administração, de renovação ou de outros serviços, salvo ajuste expresso e por escrito.',
    'Os parceiros declaram ciência e concordância com os percentuais, valores e condições desta cláusula, que não cria obrigação nova para o LOCADOR nem para o LOCATÁRIO.',
  ]
  const nomes = itens.map(i => i.nome)
  const nomesTexto = nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}` : nomes[0]
  return {
    titulo: 'Da parceria de intermediação imobiliária e do pagamento da comissão',
    corpo: [
      `A locação foi intermediada por ${nomeAdm ? `${nomeAdm}, nesta cláusula denominada ADMINISTRADORA` : 'ADMINISTRADORA'}, em parceria com ${nomesTexto}, já qualificad${nomes.length > 1 ? 'os' : 'o(a)'} neste contrato, pela comissão total de ${valorTexto(p.totalCentavos)}.`,
      ...paragrafos.map((t, i) => `Parágrafo ${ORDINAIS[i]}. ${t}`),
    ].join('\n\n'),
  }
}
