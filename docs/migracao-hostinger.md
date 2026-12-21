# Migração Vercel → Hostinger (Web Apps / Node.js)

Iniciada em 21/12/2026, depois que a Vercel desativou todos os projetos do time
(`402 DEPLOYMENT_DISABLED`, cota do plano Hobby). **Só a hospedagem muda.**
Supabase (banco, login, storage), Stripe, Resend, Maximiza e e-mail ficam
como estão: nenhum dado sai de onde está.

Destino: plano **Cloud Startup** da Hostinger (servidor no Brasil, 4 núcleos,
4 GB RAM, Node 24.x gerenciado; o painel lista Next.js como compatível).

---

## 1. O que muda no código (já feito)

| Mudança | Por quê |
|---|---|
| `src/lib/url-publica.ts` (`origemPublica`) usado em assinatura, revisão, download do PDF assinado, certificado e PDF final | Os links montavam `proto://host` dos cabeçalhos da Vercel. Atrás de outro proxy o host pode chegar como `localhost:PORTA`; aí cai pro `NEXT_PUBLIC_APP_URL`. Domínio público é sempre `https`. |
| `/api/diagnostico/proxy` (fechado pelo `CRON_SECRET`) | Conferir no servidor novo que o IP do cliente e o host chegam certos. |
| Reset de senha pelo admin usa `NEXT_PUBLIC_APP_URL` | Lia só `NEXT_PUBLIC_SITE_URL`, que não existe em produção — o link saía relativo. Bug antigo. |

Nada depende de pacote `@vercel/*`. Imagens já passam pelo loader do Supabase.
`sharp` tem binário Linux no `package-lock.json`. PDFs são JS puro.

## 2. Build

Medido em 21/12/2026 (Windows, build limpo): **~35 s, pico de ~3 GB de RAM**
(Turbopack + workers). Cabe nos 4 GB do plano, com pouca folga.

- Comando de build: `npm run build` · start: `npm start` · Node **24.x**
- **Plano B se o build estourar memória no servidor:** compilar no GitHub
  Actions (ou no PC) e subir o resultado, em vez de compilar na Hostinger.

**Medido no servidor (21/12/2026):** o 1º build morreu após 5 min com `TurbopackInternalError: creating new process` — a hospedagem compartilhada não deixa o Turbopack abrir processos Node pros loaders (PostCSS, Sentry). Resolvido com `NEXT_BUILD_ENXUTO=1` (variável no painel), que no `next.config.ts` põe loaders e geração estática em threads, um worker só e teto de memória. O comando de build continua `npm run build` (o painel não aceita comando livre, só scripts que ele detectou). Webpack (`--webpack`) também compila, mas pede ~5,7 GB: descartado.

**`request.url` atrás do proxy é `https://0.0.0.0:3000`.** Rota que monta redirecionamento com `request.url`/`nextUrl.origin` manda o usuário pra lá. Usar `origemPublica(request.headers)`. O `proxy.ts` (middleware) não sofre disso. O proxy repassa `Host`, `X-Forwarded-Host/Proto` e o IP real do cliente (IPv4 e IPv6) no `X-Forwarded-For`.

As variáveis `NEXT_PUBLIC_*` entram **no build** (ficam gravadas no JS).
Precisam estar cadastradas no painel **antes** do primeiro build.

## 3. Variáveis de ambiente

A Vercel guarda todas como *Secret*: **nenhum valor pode ser lido de lá**
(nem `vercel env pull`). Cada valor vem da origem. O dono cadastra no painel
da Hostinger (Web App → Environment variables); ninguém cola segredo em chat.

| Variável | De onde vem |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API |
| `NEXT_PUBLIC_APP_URL` | `https://www.aluguelcuiaba.com.br` (ver §5: www é o canônico dos webhooks) — no teste, o subdomínio provisório |
| `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_WHATSAPP_DEFAULT` | o dono sabe; não são segredos |
| `CRON_SECRET` | **gerar novo** (só os nossos crons usam) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | caixa de e-mail da Hostinger (hPanel → E-mails) |
| `RESEND_API_KEY` | painel do Resend (gerar nova se preciso) |
| `STRIPE_SECRET_KEY`, `STRIPE_PRICE_BASICO`, `STRIPE_PRICE_PROFISSIONAL` | painel do Stripe |
| `STRIPE_WEBHOOK_SECRET` | Stripe → Developers → Webhooks → endpoint → *Signing secret* (o endpoint não muda, o domínio é o mesmo) |
| `MAXIMIZA_EMAIL`, `MAXIMIZA_SENHA`, `MAXIMIZA_CNPJ_TESTE`, `MAXIMIZA_FORCAR_CNPJ_TESTE`, `MAXIMIZA_DEMO` | o dono / Maximiza |
| `MAXIMIZA_AMBIENTE` | **o dono define.** `1` emite apólice de verdade. |
| `MAXIMIZA_WEBHOOK_SEGREDO` | está no meio das URLs cadastradas na Maximiza. Sem o valor: gerar novo e recadastrar as 3 URLs lá (`/analise`, `/biometria`, `/arquivos`) |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | onde o par foi guardado. Sem a privada: gerar par novo; quem ativou notificação ativa de novo |
| `NEXT_PUBLIC_SENTRY_DSN` | Sentry → projeto → Client Keys |
| `SENTRY_AUTH_TOKEN` | Sentry → gerar token novo (só build; sem ele o upload de source map é pulado, o app funciona) |

Não copiar: `VERCEL_*`, `TURBO_*`, `NX_DAEMON` — são da plataforma.

**Feito em 21/12/2026:** o arquivo `Documentos/aluguelcuiaba-producao.env` (fora do repo) já tem tudo montado a partir do `.env.local` — o Supabase dele é o de produção (conferido pela contagem de imóveis) — mais `CRON_SECRET`, par VAPID e `MAXIMIZA_WEBHOOK_SEGREDO` **novos**. Faltam só `SMTP_PASS` e `STRIPE_WEBHOOK_SECRET`. Stripe veio com chave de **teste**; trocar se produção usava live.

**VAPID novo sem perder inscritos:** o modal de push (`ressincronizarChave`) detecta navegador inscrito com chave antiga e reinscreve sozinho na próxima visita; o `/api/push/subscribe` herda o `user_id` da inscrição antiga (`endpoint_anterior`) e apaga a linha velha.

## 4. Crons

Na Vercel ficavam no `vercel.json` (horário **UTC**). Na Hostinger: hPanel →
Avançado → Cron Jobs, um por rota, chamando com o segredo:

```
curl -fsS -m 330 -H "Authorization: Bearer <CRON_SECRET>" https://www.aluguelcuiaba.com.br/api/renovar
```

| Rota | Vercel (UTC) | Equivale em Cuiabá (UTC−4) |
|---|---|---|
| `/api/renovar` | `0 12 * * *` | 08:00 |
| `/api/cron/avisos-vencimento` | `0 11 * * *` | 07:00 |
| `/api/cron/importacoes` | `0 7 * * *` | 03:00 — roda até ~4 min, por isso `-m 330` |

**Conferir o fuso do servidor** antes de cadastrar (o cron da Hostinger usa a
hora do servidor, não UTC necessariamente) e converter.

`/api/cron/anuncios-parados` existe mas **nunca foi agendado** na Vercel.
Fica como estava até o dono decidir.

## 5. DNS — inventário (21/12/2026)

Os nameservers do domínio estão na Vercel (`ns1/ns2.vercel-dns.com`). O
e-mail é da Hostinger e depende destes registros. **Nenhum pode se perder.**

| Nome | Tipo | Valor |
|---|---|---|
| @ | MX | 10 `mx1.hostinger.com.` |
| @ | MX | 20 `mx2.hostinger.com.` |
| @ | TXT | `v=spf1 include:_spf.mail.hostinger.com ~all` |
| _dmarc | TXT | `v=DMARC1; p=none` |
| hostingermail-a._domainkey | CNAME | `hostingermail-a.dkim.mail.hostinger.com.` |
| hostingermail-b._domainkey | CNAME | `hostingermail-b.dkim.mail.hostinger.com.` |
| hostingermail-c._domainkey | CNAME | `hostingermail-c.dkim.mail.hostinger.com.` |
| autoconfig | CNAME | `autoconfig.mail.hostinger.com.` |
| autodiscover | CNAME | `autodiscover.mail.hostinger.com.` |
| @ | TXT | `google-site-verification=a1zvtre4qIwBK_g4twD-LW4r17Rocn0r-ZDT7kPoZDA` |
| @ | TXT | `399a7d411ae8a9a044eac9bb76beb866` (verificação; origem não identificada — manter) |
| @, www, * | ALIAS | Vercel → **trocar** pelo destino da Hostinger |

CAA: os padrões da Vercel liberam `letsencrypt.org`, `sectigo.com`, `pki.goog`.
Se o DNS novo tiver CAA, manter `letsencrypt.org` (SSL da Hostinger).

**www vs apex:** o webhook da Maximiza é fixo em `https://www.…`. O www tem
que servir o app **sem redirecionar** (redirect pode perder o POST). O apex
pode redirecionar pro www, ou servir os dois.

## 6. Ordem da virada

1. Criar o Web App na Hostinger num **subdomínio provisório** (o domínio real
   continua apontando pra Vercel).
2. Cadastrar as variáveis (§3) com `NEXT_PUBLIC_APP_URL` = subdomínio provisório.
3. Deploy. Se o build estourar memória → plano B (§2).
4. Testar no provisório (§7).
5. Trocar `NEXT_PUBLIC_APP_URL` para `https://www.aluguelcuiaba.com.br` e
   rebuildar.
6. Supabase → Authentication → URL Configuration: conferir Site URL e
   Redirect URLs com apex e www (provisório pode entrar só durante o teste).
7. Ligar o domínio ao Web App na Hostinger, recriando **todos** os registros
   da §5 antes de trocar os nameservers (ou trocando só os registros do site).
8. Esperar o SSL emitir; rodar §7 de novo no domínio real.
9. Cadastrar os crons (§4).
10. Atualizar a política de privacidade (`src/app/(public)/privacidade`
    cita "Vercel Inc." como hospedagem) e o texto de `/admin/push`.

## 7. Checklist de verificação

- [ ] `/api/diagnostico/proxy`: `ip_usado_pelo_app` = **seu** IP (compare com
      um "qual meu IP"), `origem_publica` = domínio público com https.
      Se o IP vier igual em tudo ou "desconhecido", **parar**: as provas de
      assinatura gravariam o IP errado.
- [ ] Home, busca, página de imóvel, mapa, blog carregam; fotos aparecem.
- [ ] Login com senha, login Google, "esqueci senha" (volta pro domínio certo).
- [ ] Painel: listar anúncios, editar um, ver que o site público atualiza (cache).
- [ ] Contrato: gerar PDF; abrir link de assinatura (link do e-mail com domínio certo); PDF final com certificado.
- [ ] Upload de foto grande (até 25 MB no server action).
- [ ] Envio de e-mail (SMTP) — ex.: convite de assinatura pra si mesmo.
- [ ] Push: ativar notificação e receber uma de teste.
- [ ] Feed dos portais `/api/portais/vrsync/<token>` responde.
- [ ] Stripe: webhook de teste pelo painel do Stripe responde 200.
- [ ] Maximiza: webhook (www) responde; uma cotação em homologação.
- [ ] Cada cron disparado manualmente com o `curl` da §4 responde 200.
- [ ] E-mail da caixa @aluguelcuiaba.com.br continua recebendo e enviando.

## 8. Volta (rollback)

Até a troca de DNS, a Vercel não é tocada: voltar é não virar. Depois da
troca, voltar é repor os nameservers/registros anteriores — **desde que** a
Vercel esteja ativa de novo (hoje está bloqueada pela cota).

## 9. Virada feita (21/12/2026)

- O site PHP vazio que segurava o domínio na Hostinger passou para o endereço
  provisório `wise-red-opossum-92.hostingersite.com`, sem ser apagado. As
  caixas de e-mail continuaram ativas.
- O Web App passou a ser `aluguelcuiaba.com.br`. O endereço provisório antigo
  dele deixou de valer.
- DNS (ainda na Vercel) ganhou só dois registros: `@ A 82.180.134.253` e
  `www CNAME aluguelcuiaba.com.br`. Eles sobrepõem os ALIAS padrão da Vercel.
  Nenhum registro de e-mail foi tocado; o MX foi conferido depois da troca.
  O `*` ainda aponta para a Vercel (subdomínio qualquer não tem uso).
- Antes da troca, a zona da Vercel foi salva com `vercel dns ls`. Para voltar,
  basta remover os dois registros novos (`vercel dns rm <id>`).
- SSL emitido pela Hostinger para apex e www, conferido por fora.
- `NEXT_PUBLIC_APP_URL` = `https://aluguelcuiaba.com.br`, o mesmo valor que
  estava na Vercel. Seguem valendo apex e www, sem redirect entre eles, então
  o webhook da Maximiza em www continua funcionando. Foi preciso **rebuildar**
  depois da troca: o sitemap e o canonical tinham saído com o endereço
  provisório.
- Fuso do cron da Hostinger: **UTC−4**, medido pela última execução de outra
  tarefa. Os horários da §4 valem assim mesmo.
- Mais adiante, se quiser, os nameservers podem ir para a Hostinger
  (`atlas.dns-parking.com` / `hyperion.dns-parking.com`). Antes, a zona dela
  precisa ter os DKIM b/c, autoconfig, autodiscover, DMARC e os dois TXT de
  verificação da §5: hoje ela só tem MX (outro, `.com.br`) e SPF.
