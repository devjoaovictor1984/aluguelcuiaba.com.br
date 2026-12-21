/**
 * Origem pública (https://host) de quem fez a requisição, pra montar links
 * que saem do servidor: e-mail, PDF, certificado.
 *
 * Usa o host real da requisição de propósito — apex e www servem o mesmo
 * site, e misturar os dois quebrava o iframe do PDF. Mas atrás de um proxy
 * que não repassa o Host (hospedagem própria, `next start`), o host vira
 * `localhost:3000` ou um IP interno; aí cai pro NEXT_PUBLIC_APP_URL, que é
 * sempre o domínio público. Sem host nenhum, idem. Em dev (localhost) também
 * vai pra env — o .env.local aponta pro localhost.
 */
type CabecalhosLeitura = { get(nome: string): string | null }

function hostInterno(host: string): boolean {
  const semPorta = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
  if (semPorta === 'localhost' || semPorta.endsWith('.localhost')) return true
  if (semPorta === '::1' || semPorta === '0.0.0.0') return true
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(semPorta)) return true // IP cru
  return !semPorta.includes('.') // nome de máquina sem domínio
}

function origemDaEnv(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/$/, '')
}

export function origemPublica(h: CabecalhosLeitura): string {
  // x-forwarded-host pode vir como lista ("a, b"): o primeiro é o do cliente
  const host = (h.get('x-forwarded-host') ?? h.get('host') ?? '').split(',')[0].trim()
  if (!host || hostInterno(host)) return origemDaEnv()
  // Domínio público é sempre https. Não confia no x-forwarded-proto: proxy
  // que termina o TLS às vezes repassa "http" do salto interno, e o link
  // sairia sem cadeado.
  return `https://${host}`
}
