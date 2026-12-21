import { NextRequest, NextResponse } from 'next/server'
import { origemPublica } from '@/lib/url-publica'

export const dynamic = 'force-dynamic'

/**
 * Mostra o que o proxy da hospedagem entrega pro app: host, protocolo e IP
 * do cliente. Serve pra conferir, depois de trocar de hospedagem, que
 *  - o IP gravado como prova (assinatura, vistoria, termo) é o do cliente;
 *  - os links de e-mail e PDF saem com o domínio público.
 *
 *   curl -H "Authorization: Bearer $CRON_SECRET" https://<dominio>/api/diagnostico/proxy
 *
 * Fechado pelo CRON_SECRET: cabeçalho de proxy revela a topologia interna.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'CRON_SECRET não configurado' }, { status: 500 })
  if (req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  }

  const h = req.headers
  const xff = h.get('x-forwarded-for')
  return NextResponse.json({
    host: h.get('host'),
    x_forwarded_host: h.get('x-forwarded-host'),
    x_forwarded_proto: h.get('x-forwarded-proto'),
    x_forwarded_for: xff,
    x_real_ip: h.get('x-real-ip'),
    // o que o rate-limit e as provas de assinatura vão gravar
    ip_usado_pelo_app: xff?.split(',')[0]?.trim() || h.get('x-real-ip') || 'desconhecido',
    origem_publica: origemPublica(h),
    request_url: req.url,
    node: process.version,
    app_url_env: process.env.NEXT_PUBLIC_APP_URL ?? null,
  }, { headers: { 'Cache-Control': 'no-store' } })
}
