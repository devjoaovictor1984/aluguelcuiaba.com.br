// Disparo dos crons na Hostinger (hPanel → Avançado → Cron Jobs → "Node.js").
// A Hostinger roda este arquivo com `node --env-file=<.env do app>`, então o
// CRON_SECRET vem das variáveis do Web App e não precisa aparecer no comando.
//
// Uso: node scripts/cron.js <tarefa>
//   renovar              → /api/renovar
//   avisos-vencimento    → /api/cron/avisos-vencimento
//   importacoes          → /api/cron/importacoes

const ROTAS = {
  renovar: '/api/renovar',
  'avisos-vencimento': '/api/cron/avisos-vencimento',
  importacoes: '/api/cron/importacoes',
}

async function main() {
  const tarefa = process.argv[2]
  const rota = ROTAS[tarefa]
  if (!rota) {
    console.error(`tarefa desconhecida: ${tarefa ?? '(nenhuma)'} — use: ${Object.keys(ROTAS).join(', ')}`)
    process.exit(2)
  }

  const segredo = process.env.CRON_SECRET
  if (!segredo) {
    console.error('CRON_SECRET ausente nas variáveis do app')
    process.exit(2)
  }

  const base = (process.env.NEXT_PUBLIC_APP_URL || 'https://aluguelcuiaba.com.br').replace(/\/$/, '')
  const inicio = Date.now()
  try {
    const res = await fetch(base + rota, {
      headers: { Authorization: `Bearer ${segredo}` },
      // A importação leva até ~4 min.
      signal: AbortSignal.timeout(330_000),
    })
    const corpo = (await res.text()).slice(0, 500)
    const seg = ((Date.now() - inicio) / 1000).toFixed(1)
    console.log(`${new Date().toISOString()} ${tarefa} → HTTP ${res.status} em ${seg}s ${corpo}`)
    if (!res.ok) process.exit(1)
  } catch (erro) {
    console.error(`${new Date().toISOString()} ${tarefa} → falhou: ${erro?.message ?? erro}`)
    process.exit(1)
  }
}

main()
