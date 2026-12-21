import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { origemPublica } from '@/lib/url-publica'

// Só caminho interno: "/painel" sim; "//outro.site", "@outro.site" ou
// "https://..." não — senão o link de login vira redirecionamento aberto.
function destinoSeguro(next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/painel'
  return next
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  // A origem vem do Host público, não do request.url: atrás do proxy da
  // hospedagem própria o request.url chega como https://0.0.0.0:3000.
  const origin = origemPublica(request.headers)
  const code = searchParams.get('code')
  const token_hash = searchParams.get('token_hash')
  const type = searchParams.get('type')
  const next = destinoSeguro(searchParams.get('next'))

  const supabase = await createClient()

  // Fluxo de redefinição de senha (token_hash)
  if (token_hash && type) {
    const { error } = await supabase.auth.verifyOtp({ token_hash, type: type as 'recovery' | 'email' })
    if (!error) return NextResponse.redirect(`${origin}${next}`)
  }

  // Fluxo normal (code exchange — magic link, Google OAuth, etc.)
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) return NextResponse.redirect(`${origin}${next}`)
  }

  return NextResponse.redirect(`${origin}/entrar?erro=link-invalido`)
}
