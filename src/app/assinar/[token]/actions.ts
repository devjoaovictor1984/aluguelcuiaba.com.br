'use server'

import { createHash, randomInt } from 'crypto'
import { headers } from 'next/headers'
import { createAdminClient } from '@/lib/supabase/admin'
import { enviarEmail } from '@/lib/email/sender'
import { subirSelfieBase64 } from '@/lib/storage/selfies'
import { garantirCodigoValidacao } from '@/lib/crm/validacao-codigo'
import { nomeDocumento, type TipoAssinatura } from '@/lib/crm/assinatura-tipos'
import { processoPodeConcluir } from '@/lib/contratos/intervenientes'

function hashOtp(code: string): string {
  return createHash('sha256').update(code).digest('hex')
}

interface ProcRow {
  user_id: string
  status: string
  titulo: string | null
  exigir_otp: boolean | null
  tipo_contrato: TipoAssinatura
  contrato_id: string
}

interface SignatarioRow {
  id: string
  assinatura_id: string
  nome: string
  email: string
  celular: string | null
  status: string
  otp_hash: string | null
  otp_expira_em: string | null
  interveniente_id: string | null
  assinatura: ProcRow | ProcRow[] | null
}

async function carregar(token: string): Promise<{ sig?: SignatarioRow; proc?: ProcRow; error?: string }> {
  const admin = createAdminClient()
  const { data } = await admin
    .from('contrato_assinatura_signatarios')
    .select('id, assinatura_id, nome, email, celular, status, otp_hash, otp_expira_em, interveniente_id, assinatura:contrato_assinaturas!inner(user_id, status, titulo, exigir_otp, tipo_contrato, contrato_id)')
    .eq('token', token)
    .maybeSingle()
  if (!data) return { error: 'Link inválido ou não encontrado.' }
  const proc = (Array.isArray(data.assinatura) ? data.assinatura[0] : data.assinatura) ?? undefined
  if (!proc) return { error: 'Processo não encontrado.' }
  if (proc.status === 'cancelado') return { error: 'Esta solicitação foi cancelada.' }
  if (data.status === 'recusado') return { error: 'Você recusou esta assinatura. Fale com quem enviou o documento.' }
  // Com assinatura facultativa o processo pode fechar antes de todos assinarem.
  if (proc.status === 'concluido' && data.status !== 'assinado') return { error: 'Este documento já foi concluído.' }
  return { sig: data as SignatarioRow, proc }
}

/** Primeira vez que a pessoa abre o link. Chamada pelo navegador: prévia de WhatsApp não conta. */
export async function registrarVisualizacao(token: string): Promise<void> {
  const { sig } = await carregar(token)
  if (!sig || sig.status !== 'pendente') return
  await createAdminClient()
    .from('contrato_assinatura_signatarios')
    .update({ visualizado_em: new Date().toISOString() })
    .eq('id', sig.id).is('visualizado_em', null)
}

/** Recusa do interveniente anuente. As demais partes seguem sem essa opção. */
export async function recusarAssinatura(token: string, motivo: string): Promise<{ error?: string; ok?: boolean }> {
  const { sig, proc, error } = await carregar(token)
  if (!sig || !proc) return { error: error ?? 'Link inválido.' }
  if (!sig.interveniente_id) return { error: 'Fale com quem enviou o documento.' }
  if (sig.status !== 'pendente') return { error: 'Você já assinou este contrato.' }
  const admin = createAdminClient()
  const texto = (motivo ?? '').trim().slice(0, 500) || null
  const { data: feito, error: upErr } = await admin
    .from('contrato_assinatura_signatarios')
    .update({ status: 'recusado', recusado_em: new Date().toISOString(), recusa_motivo: texto, otp_hash: null, otp_expira_em: null })
    .eq('id', sig.id).eq('status', 'pendente').select('id')
  if (upErr || !feito?.length) return { error: 'Não consegui registrar a recusa. Tente de novo.' }
  if (proc.tipo_contrato === 'locacao') {
    const { data: g } = await admin.from('contrato_geracoes').select('contrato_id').eq('id', proc.contrato_id).maybeSingle()
    if (g) {
      await admin.from('eventos_contrato').insert({
        contrato_id: g.contrato_id, user_id: proc.user_id, tipo: 'contrato_atualizado',
        descricao: `${sig.nome} (interveniente anuente) recusou a assinatura do contrato`,
        metadata: { signatario_id: sig.id, interveniente_id: sig.interveniente_id },
      })
    }
  }
  return { ok: true }
}

// Salva e-mail + celular informados pelo signatário no momento de assinar.
// O e-mail aqui passa a ser o destino do OTP (se exigido) e do contrato final.
export async function salvarContatoSignatario(token: string, email: string, celular: string) {
  const { sig, error } = await carregar(token)
  if (!sig) return { error: error ?? 'Link inválido.' }
  if (sig.status === 'assinado') return { error: 'Você já assinou este contrato.' }

  const emailLimpo = (email ?? '').trim().toLowerCase()
  const celLimpo = (celular ?? '').replace(/\D/g, '')
  if (!/\S+@\S+\.\S+/.test(emailLimpo)) return { error: 'Informe um e-mail válido.' }
  if (celLimpo.length < 10 || celLimpo.length > 13) return { error: 'Informe um celular válido com DDD.' }

  const admin = createAdminClient()
  // Trocou o e-mail? invalida qualquer OTP pendente (o código antigo foi pro e-mail antigo).
  const patch: Record<string, unknown> = { email: emailLimpo, celular: celLimpo }
  if (emailLimpo !== sig.email.toLowerCase()) { patch.otp_hash = null; patch.otp_expira_em = null }
  const { error: upErr } = await admin
    .from('contrato_assinatura_signatarios')
    .update(patch)
    .eq('id', sig.id)
  if (upErr) return { error: upErr.message }
  return { ok: true, email: emailLimpo }
}

export async function solicitarOtp(token: string) {
  const { sig, error } = await carregar(token)
  if (!sig) return { error: error ?? 'Link inválido.' }
  if (sig.status === 'assinado') return { error: 'Você já assinou este contrato.' }

  const admin = createAdminClient()
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0')
  const expira = new Date(Date.now() + 10 * 60 * 1000).toISOString()

  const { error: upErr } = await admin
    .from('contrato_assinatura_signatarios')
    .update({ otp_hash: hashOtp(codigo), otp_expira_em: expira })
    .eq('id', sig.id)
  if (upErr) return { error: upErr.message }

  const r = await enviarEmail({
    to: sig.email,
    subject: 'Seu código de assinatura',
    html: `
      <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;color:#1f2937">
        <p>Olá ${sig.nome},</p>
        <p>Seu código para assinar o contrato é:</p>
        <p style="font-size:30px;font-weight:bold;letter-spacing:6px;color:#6d28d9">${codigo}</p>
        <p style="font-size:12px;color:#6b7280">Válido por 10 minutos. Não compartilhe este código.</p>
      </div>
    `,
    canal: 'assinatura_otp',
  })
  if (r.error) return { error: `Falha ao enviar o código: ${r.error}` }
  return { ok: true, email: sig.email.replace(/^(.).*(@.*)$/, '$1***$2') }
}

export async function confirmarAssinatura(token: string, payload: {
  otp: string
  selfie_b64: string
  assinatura_b64: string
  consentimento: boolean
  geo?: string | null
}) {
  const { sig, proc, error } = await carregar(token)
  if (!sig || !proc) return { error: error ?? 'Link inválido.' }
  if (sig.status === 'assinado') return { error: 'Você já assinou este contrato.' }

  if (!payload.consentimento) return { error: 'É preciso aceitar o termo de consentimento.' }
  if (!sig.celular) return { error: 'Informe seu e-mail e celular antes de assinar.' }
  if (!payload.selfie_b64?.startsWith('data:image')) return { error: 'Selfie obrigatória.' }
  if (!payload.assinatura_b64?.startsWith('data:image')) return { error: 'Assinatura obrigatória.' }

  // Verifica OTP apenas se o processo exigir
  const exigirOtp = proc.exigir_otp !== false
  if (exigirOtp) {
    if (!sig.otp_hash || !sig.otp_expira_em) return { error: 'Solicite o código primeiro.' }
    if (new Date(sig.otp_expira_em).getTime() < Date.now()) return { error: 'Código expirado. Solicite outro.' }
    if (hashOtp((payload.otp ?? '').trim()) !== sig.otp_hash) return { error: 'Código incorreto.' }
  }

  const admin = createAdminClient()
  const hdrs = await headers()
  const ip = hdrs.get('x-forwarded-for')?.split(',')[0].trim() ?? hdrs.get('x-real-ip') ?? null
  const ua = hdrs.get('user-agent') ?? null
  const agora = new Date().toISOString()

  // Selfie é dado biométrico: vai pro bucket privado 'selfies' e o banco
  // guarda só o caminho. A URL é assinada na hora de renderizar o
  // certificado. Mesmo tratamento da vistoria e do termo de chaves (v53).
  const selfie = await subirSelfieBase64(
    admin,
    payload.selfie_b64,
    `${proc.user_id}/assinaturas/${sig.assinatura_id}/${sig.id}`,
  )
  if (selfie.error || !selfie.path) return { error: selfie.error ?? 'Falha ao salvar a selfie.' }

  const { error: upErr } = await admin
    .from('contrato_assinatura_signatarios')
    .update({
      status: 'assinado',
      selfie_path: selfie.path,
      assinatura_b64: payload.assinatura_b64,
      consentimento_em: agora,
      assinado_em: agora,
      otp_verificado_em: exigirOtp ? agora : null,
      ip, user_agent: ua, geo: payload.geo ?? null,
    })
    .eq('id', sig.id)
  if (upErr) return { error: upErr.message }

  // Todos assinaram? → conclui o processo, TRAVA o contrato e envia a via final
  // Interveniente marcado como facultativo não segura a conclusão.
  const { data: situacao } = await admin
    .from('contrato_assinatura_signatarios')
    .select('status, obrigatorio')
    .eq('assinatura_id', sig.assinatura_id)
  if (processoPodeConcluir(situacao ?? [])) {
    await admin
      .from('contrato_assinaturas')
      .update({ status: 'concluido', concluido_em: agora })
      .eq('id', sig.assinatura_id)

    // Código público de autenticidade (v83): nasce junto com a conclusão pra
    // já valer no e-mail e no carimbo da via final.
    const codigoValidacao = await garantirCodigoValidacao(admin, sig.assinatura_id, null)

    // Trava o contrato: vira 'assinado' (editor passa a ser somente leitura — só aditivo).
    if (proc.tipo_contrato === 'locacao') {
      await admin.from('contrato_geracoes')
        .update({ status: 'assinado', assinado_em: agora })
        .eq('id', proc.contrato_id)
    } else if (proc.tipo_contrato === 'administracao') {
      // Aditivo não tem geração pra marcar: a trava dele é o próprio
      // processo concluído (situacaoAssinaturaDocumento).
      await admin.from('contrato_admin_geracoes')
        .update({ status: 'assinado', assinado_em: agora })
        .eq('contrato_admin_id', proc.contrato_id)
    }

    // Envia o link de download do contrato assinado pra cada signatário (best-effort)
    const host = hdrs.get('x-forwarded-host') ?? hdrs.get('host')
    const proto = hdrs.get('x-forwarded-proto') ?? 'https'
    const base = host ? `${proto}://${host}` : (process.env.NEXT_PUBLIC_APP_URL ?? '')
    const titulo = proc.titulo ?? 'Contrato'
    const doc = nomeDocumento(proc.tipo_contrato)
    const Doc = doc === 'contrato' ? 'Contrato' : 'Termo aditivo'
    const { data: todos } = await admin
      .from('contrato_assinatura_signatarios')
      .select('nome, email, token')
      .eq('assinatura_id', sig.assinatura_id)
      .eq('status', 'assinado')
    for (const t of todos ?? []) {
      const dl = `${base}/api/assinaturas/${sig.assinatura_id}/pdf-final?st=${t.token}`
      await enviarEmail({
        to: t.email,
        subject: `${Doc} assinado — ${titulo}`,
        html: `
          <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;color:#1f2937">
            <h2 style="color:#16a34a">${Doc} assinado por todas as partes ✅</h2>
            <p>Olá ${t.nome},</p>
            <p>O ${doc} <strong>${titulo}</strong> foi assinado por todos. Baixe a via final (${doc} + certificado de assinatura):</p>
            <p style="margin:24px 0"><a href="${dl}" style="background:#6d28d9;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:bold">Baixar ${doc} assinado</a></p>
            <p style="font-size:12px;color:#6b7280">Se o botão não abrir, copie e cole:<br>${dl}</p>
            ${codigoValidacao ? `<p style="font-size:12px;color:#6b7280;border-top:1px solid #e5e7eb;padding-top:12px">
              Código de validação: <strong style="font-family:monospace;color:#1f2937">${codigoValidacao}</strong><br>
              Qualquer pessoa confere a autenticidade do ${doc} em ${base}/validar — sem precisar de conta.
            </p>` : ''}
          </div>
        `,
        canal: 'assinatura_concluida',
      })
    }
  }

  return { ok: true }
}
