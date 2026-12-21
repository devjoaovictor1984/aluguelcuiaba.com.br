import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'

export async function POST(req: NextRequest) {
  let payload: { endpoint?: string; p256dh?: string; auth?: string; user_agent?: string; endpoint_anterior?: string }
  try {
    payload = await req.json()
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 })
  }

  const { endpoint, p256dh, auth, user_agent, endpoint_anterior } = payload
  if (!endpoint || !p256dh || !auth) {
    return NextResponse.json({ error: 'Faltam endpoint/p256dh/auth' }, { status: 400 })
  }

  // user_id é opcional — convidado anônimo pode se inscrever
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const admin = createAdminClient()

  // Reinscrição por troca da chave VAPID (ver ressincronizarChave no modal):
  // a inscrição antiga morre e o navegador ganha endpoint novo. Herda o dono
  // da antiga — quem reinscreve pode estar deslogado — e apaga a linha velha,
  // que só daria erro no envio. O endpoint é uma URL secreta do navegador,
  // então quem o conhece é o próprio dono.
  let userIdHerdado: string | null = null
  if (endpoint_anterior && endpoint_anterior !== endpoint) {
    const { data: antiga } = await admin
      .from('push_subscriptions')
      .select('user_id')
      .eq('endpoint', endpoint_anterior)
      .maybeSingle()
    userIdHerdado = antiga?.user_id ?? null
    await admin.from('push_subscriptions').delete().eq('endpoint', endpoint_anterior)
  }

  const { error } = await admin
    .from('push_subscriptions')
    .upsert(
      {
        user_id: user?.id ?? userIdHerdado,
        endpoint,
        p256dh,
        auth,
        user_agent: user_agent?.slice(0, 200) ?? null,
        last_seen: new Date().toISOString(),
      },
      { onConflict: 'endpoint' }
    )

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
