'use server'

import { randomBytes } from 'crypto'
import { headers } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { exigirAcessoCRM } from '@/lib/crm/acesso'
import { enviarEmail } from '@/lib/email/sender'
import { processoUnico, nomeDocumento, type TipoAssinatura } from '@/lib/crm/assinatura-tipos'
import { situacaoAssinaturaDocumento } from '@/lib/crm/assinatura-lock'
import { createAdminClient } from '@/lib/supabase/admin'
import { fotografarIntervenientes, situacaoDocumento } from '@/lib/contratos/intervenientes-dados'

function gerarToken(): string {
  return randomBytes(24).toString('base64url')
}

async function baseUrl(): Promise<string> {
  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host')
  const proto = h.get('x-forwarded-proto') ?? 'https'
  if (host) return `${proto}://${host}`
  return process.env.NEXT_PUBLIC_APP_URL ?? ''
}

function emailConvite(nome: string, papel: string | null, titulo: string, url: string, emitente: string, exigirOtp = true, documento = 'contrato'): string {
  const comoFunciona = exigirOtp
    ? 'É rápido e seguro: você confere o documento, informa seu e-mail e celular, recebe um código por e-mail, tira uma selfie e assina na tela.'
    : 'É rápido e seguro: você confere o documento, informa seu e-mail e celular, tira uma selfie e assina na tela.'
  return `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#1f2937">
      <h2 style="color:#6d28d9">Assinatura de ${documento}</h2>
      <p>Olá ${nome},</p>
      <p>${emitente} solicitou sua assinatura no ${documento} <strong>${titulo}</strong>${papel ? ` (como <strong>${papel}</strong>)` : ''}.</p>
      <p>${comoFunciona}</p>
      <p style="margin:24px 0">
        <a href="${url}" style="background:#6d28d9;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:bold">Revisar e assinar</a>
      </p>
      <p style="font-size:12px;color:#6b7280">Se o botão não funcionar, copie e cole no navegador:<br>${url}</p>
    </div>
  `
}

/**
 * Pendências de placeholder do contrato, pela rota do PDF (?pendencias=1).
 * Repassa o cookie da sessão: a rota autoriza pelo dono logado, como no
 * botão "Visualizar PDF".
 */
async function pendenciasDoContrato(
  tipo: 'locacao' | 'administracao',
  contratoId: string,
): Promise<{ travam: Array<{ rotulo: string }>; erro?: string }> {
  const h = await headers()
  const rota = tipo === 'locacao'
    ? `/api/contratos/${contratoId}/pdf?pendencias=1`
    : `/api/contratos-admin/${contratoId}/pdf?pendencias=1`
  try {
    const resp = await fetch(`${await baseUrl()}${rota}`, {
      headers: { cookie: h.get('cookie') ?? '' },
      cache: 'no-store',
    })
    if (!resp.ok) {
      return { travam: [], erro: 'Não consegui conferir as pendências do contrato. Abra o PDF pra ver o que falta e tente de novo.' }
    }
    const j = await resp.json() as { motor: string; pendencias: Array<{ rotulo: string; nivel: string }> }
    // Contrato no motor legado não tem marcador no texto: nada a travar.
    if (j.motor !== 'v2') return { travam: [] }
    return { travam: j.pendencias.filter(p => p.nivel !== 'opcional') }
  } catch {
    return { travam: [], erro: 'Não consegui conferir as pendências do contrato. Tente de novo.' }
  }
}

async function marcarConviteEnviado(admin: ReturnType<typeof createAdminClient>, signatarioId: string) {
  await admin.from('contrato_assinatura_signatarios')
    .update({ convite_enviado_em: new Date().toISOString() }).eq('id', signatarioId)
}

export interface SignatarioInput {
  nome: string
  email: string
  papel?: string | null
  /** Interveniente anuente do contrato de locação (v110). */
  interveniente_id?: string | null
  /** false = o processo conclui sem esta assinatura. Só vale para interveniente. */
  obrigatorio?: boolean
}

export interface CriarProcessoInput {
  tipo_contrato: TipoAssinatura
  contrato_id: string // chave do PDF — ver assinatura-tipos.ts
  titulo: string
  signatarios: SignatarioInput[]
  exigirOtp?: boolean // default true — quando false, assina só com selfie + assinatura
}

export async function criarProcessoAssinatura(input: CriarProcessoInput) {
  const acesso = await exigirAcessoCRM()
  const supabase = await createClient()

  if (!input.contrato_id) return { error: 'Contrato inválido.' }
  const signatarios = (input.signatarios ?? []).filter(s => s.nome?.trim() && /\S+@\S+\.\S+/.test(s.email ?? ''))
  if (signatarios.length === 0) return { error: 'Adicione pelo menos 1 signatário com nome e e-mail válido.' }
  const exigirOtp = input.exigirOtp !== false

  // Aditivo e distrato têm um processo só por vez: dois em paralelo seriam
  // duas trilhas pro mesmo documento, e a assinatura desenhada no PDF viria
  // de um ou de outro conforme a hora.
  if (processoUnico(input.tipo_contrato)) {
    const doc = nomeDocumento(input.tipo_contrato)
    const situacao = await situacaoAssinaturaDocumento(
      supabase,
      input.tipo_contrato as 'aditivo_locacao' | 'aditivo_administracao' | 'distrato_locacao',
      input.contrato_id,
    )
    if (situacao === 'concluido') return { error: `Este ${doc} já foi assinado por todas as partes.` }
    if (situacao === 'enviado') return { error: `Este ${doc} já está em assinatura. Cancele o envio atual antes de mandar de novo.` }
  }

  // Nada em vermelho vai pra assinatura: campo [PENDENTE] no texto trava o
  // envio. A lista vem da mesma rota que gera o PDF, pra trava e documento
  // nunca divergirem.
  if (input.tipo_contrato === 'locacao' || input.tipo_contrato === 'administracao') {
    const r = await pendenciasDoContrato(input.tipo_contrato, input.contrato_id)
    if (r.erro) return { error: r.erro }
    if (r.travam.length > 0) {
      const lista = r.travam.slice(0, 6).map(p => p.rotulo).join('; ')
      const resto = r.travam.length > 6 ? ` e mais ${r.travam.length - 6}` : ''
      return {
        error: `O contrato tem ${r.travam.length} campo(s) pendente(s) e não pode ir pra assinatura: ${lista}${resto}. Complete os cadastros (veja o painel de pendências no editor) e envie de novo.`,
      }
    }
  }

  // Aqui havia uma trava: sem o número da apólice, o contrato de locação
  // com seguro fiança não ia pra assinatura. Caiu na v100 — a apólice é
  // emitida dias depois e chega por e-mail da seguradora, então a trava
  // segurava o contrato por um número que ninguém tinha. O que vai impresso
  // na cláusula de garantia agora é o nº da contratação, que sai na hora,
  // e o próprio contrato avisa que a apólice será enviada por e-mail.

  // Intervenientes: só os deste contrato, com a obrigatoriedade gravada no
  // cadastro (a que vem da tela não é levada em conta).
  const admin = createAdminClient()
  const obrigatorioPorId = new Map<string, boolean>()
  let contratoLocacaoId: string | null = null
  let antes: Awaited<ReturnType<typeof situacaoDocumento>> | null = null
  if (input.tipo_contrato === 'locacao') {
    const { data: ger } = await supabase
      .from('contrato_geracoes').select('contrato_id')
      .eq('id', input.contrato_id).eq('user_id', acesso.userId).maybeSingle()
    if (!ger) return { error: 'Contrato não encontrado.' }
    contratoLocacaoId = ger.contrato_id as string
    antes = await situacaoDocumento(admin, contratoLocacaoId)
    const { data: ints } = await supabase
      .from('contrato_intervenientes').select('id, nome, assinatura_obrigatoria')
      .eq('contrato_id', contratoLocacaoId).is('removido_em', null)
    for (const i of ints ?? []) obrigatorioPorId.set(i.id, i.assinatura_obrigatoria)
    const naLista = new Set(signatarios.map(s => s.interveniente_id).filter(Boolean))
    const faltam = (ints ?? []).filter(i => i.assinatura_obrigatoria && !naLista.has(i.id))
    if (faltam.length > 0) {
      return { error: `${faltam.map(f => f.nome).join(', ')} tem assinatura obrigatória e não está na lista. Inclua com e-mail, ou marque a assinatura como facultativa em "Intervenientes anuentes".` }
    }
  }
  if (signatarios.some(s => s.interveniente_id && !obrigatorioPorId.has(s.interveniente_id))) {
    return { error: 'Interveniente não encontrado neste contrato. Atualize a página.' }
  }
  if (signatarios.every(s => s.interveniente_id && !obrigatorioPorId.get(s.interveniente_id))) {
    return { error: 'Inclua ao menos uma assinatura obrigatória.' }
  }

  const { data: proc, error } = await supabase
    .from('contrato_assinaturas')
    .insert({
      user_id: acesso.userId,
      tipo_contrato: input.tipo_contrato,
      contrato_id: input.contrato_id,
      titulo: input.titulo ?? null,
      status: 'enviado',
      exigir_otp: exigirOtp,
    })
    .select('id')
    .single()
  if (error || !proc) return { error: error?.message ?? 'Falha ao criar processo.' }

  const rows = signatarios.map((s, i) => ({
    assinatura_id: proc.id,
    nome: s.nome.trim(),
    email: s.email.trim().toLowerCase(),
    papel: s.papel?.trim() || null,
    token: gerarToken(),
    ordem: i,
    interveniente_id: s.interveniente_id || null,
    obrigatorio: s.interveniente_id ? obrigatorioPorId.get(s.interveniente_id) !== false : true,
  }))

  const { data: inseridos, error: errS } = await supabase
    .from('contrato_assinatura_signatarios')
    .insert(rows)
    .select('id, nome, email, papel, token')
  if (errS) {
    await supabase.from('contrato_assinaturas').delete().eq('id', proc.id)
    return { error: errS.message }
  }

  // Foto dos intervenientes antes de qualquer convite: mudar o cadastro
  // depois não altera o que as partes leem.
  if (contratoLocacaoId && antes) {
    const erroFoto = await fotografarIntervenientes(admin, input.contrato_id, contratoLocacaoId, antes)
    if (erroFoto) {
      await supabase.from('contrato_assinaturas').delete().eq('id', proc.id)
      return { error: erroFoto }
    }
  }

  // Nome do emitente pro e-mail
  const { data: perfil } = await supabase.from('perfis').select('razao_social, nome').eq('id', acesso.userId).maybeSingle()
  const emitente = perfil?.razao_social || perfil?.nome || 'AluguelCuiabá'

  const base = await baseUrl()
  for (const s of inseridos ?? []) {
    const url = `${base}/assinar/${s.token}`
    const envio = await enviarEmail({
      to: s.email,
      subject: `Assinatura — ${input.titulo}`,
      html: emailConvite(s.nome, s.papel, input.titulo, url, emitente, exigirOtp, nomeDocumento(input.tipo_contrato)),
      canal: 'assinatura_convite',
    })
    if (!envio.error) await marcarConviteEnviado(admin, s.id)
  }

  return { ok: true, id: proc.id }
}

// Corrige o e-mail de um signatário pendente (ex.: digitado errado) e, em
// seguida, reenvia o convite com o link de assinatura pro e-mail correto.
export async function atualizarEmailSignatario(signatarioId: string, email: string, reenviar = true) {
  const acesso = await exigirAcessoCRM()
  const supabase = await createClient()

  const emailLimpo = (email ?? '').trim().toLowerCase()
  if (!/\S+@\S+\.\S+/.test(emailLimpo)) return { error: 'E-mail inválido.' }

  const { data: s } = await supabase
    .from('contrato_assinatura_signatarios')
    .select('id, nome, papel, token, status, assinatura:contrato_assinaturas!inner(user_id, titulo, status, tipo_contrato)')
    .eq('id', signatarioId)
    .maybeSingle()
  const a = (Array.isArray(s?.assinatura) ? s?.assinatura[0] : s?.assinatura) as { user_id: string; titulo: string | null; status: string; tipo_contrato: TipoAssinatura } | undefined
  if (!s || a?.user_id !== acesso.userId) return { error: 'Signatário não encontrado.' }
  if (s.status === 'assinado') return { error: 'Este signatário já assinou.' }
  if (s.status === 'recusado') return { error: 'Este signatário recusou. Cancele o envio e crie outro.' }
  if (a?.status === 'cancelado') return { error: 'Processo cancelado.' }

  const { error } = await supabase
    .from('contrato_assinatura_signatarios')
    .update({ email: emailLimpo, otp_hash: null, otp_expira_em: null })
    .eq('id', signatarioId)
  if (error) return { error: error.message }

  if (reenviar) {
    const { data: perfil } = await supabase.from('perfis').select('razao_social, nome').eq('id', acesso.userId).maybeSingle()
    const emitente = perfil?.razao_social || perfil?.nome || 'AluguelCuiabá'
    const url = `${await baseUrl()}/assinar/${s.token}`
    const envio = await enviarEmail({
      to: emailLimpo,
      subject: `Assinatura — ${a?.titulo ?? 'Contrato'}`,
      html: emailConvite(s.nome, s.papel, a?.titulo ?? 'Contrato', url, emitente, true, nomeDocumento(a?.tipo_contrato ?? 'locacao')),
      canal: 'assinatura_convite',
    })
    if (!envio.error) await marcarConviteEnviado(createAdminClient(), s.id)
  }
  return { ok: true }
}

// Reenvia o convite (link de assinatura) pro e-mail atual do signatário.
export async function reenviarConviteSignatario(signatarioId: string) {
  const acesso = await exigirAcessoCRM()
  const supabase = await createClient()

  const { data: s } = await supabase
    .from('contrato_assinatura_signatarios')
    .select('id, nome, email, papel, token, status, assinatura:contrato_assinaturas!inner(user_id, titulo, status, tipo_contrato)')
    .eq('id', signatarioId)
    .maybeSingle()
  const a = (Array.isArray(s?.assinatura) ? s?.assinatura[0] : s?.assinatura) as { user_id: string; titulo: string | null; status: string; tipo_contrato: TipoAssinatura } | undefined
  if (!s || a?.user_id !== acesso.userId) return { error: 'Signatário não encontrado.' }
  if (s.status === 'assinado') return { error: 'Este signatário já assinou.' }
  if (s.status === 'recusado') return { error: 'Este signatário recusou. Cancele o envio e crie outro.' }
  if (a?.status === 'cancelado') return { error: 'Processo cancelado.' }

  const { data: perfil } = await supabase.from('perfis').select('razao_social, nome').eq('id', acesso.userId).maybeSingle()
  const emitente = perfil?.razao_social || perfil?.nome || 'AluguelCuiabá'
  const url = `${await baseUrl()}/assinar/${s.token}`
  const r = await enviarEmail({
    to: s.email,
    subject: `Assinatura — ${a?.titulo ?? 'Contrato'}`,
    html: emailConvite(s.nome, s.papel, a?.titulo ?? 'Contrato', url, emitente, true, nomeDocumento(a?.tipo_contrato ?? 'locacao')),
    canal: 'assinatura_convite',
  })
  if (r.error) return { error: `Falha ao enviar: ${r.error}` }
  await marcarConviteEnviado(createAdminClient(), s.id)
  return { ok: true }
}

export async function cancelarProcessoAssinatura(processoId: string) {
  const acesso = await exigirAcessoCRM()
  const supabase = await createClient()
  const { error } = await supabase
    .from('contrato_assinaturas')
    .update({ status: 'cancelado' })
    .eq('id', processoId)
    .eq('user_id', acesso.userId)
  if (error) return { error: error.message }
  return { ok: true }
}

