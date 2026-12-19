-- ─────────────────────────────────────────────────────────────────────
-- v110 · Intervenientes anuentes e partilha da comissão de intermediação
--
-- POR QUE: corretor ou imobiliária parceira que participou da locação não
-- é testemunha, locador, locatário nem fiador. Até aqui não havia onde
-- registrá-lo sem dar a ele um papel errado, e a parte dele na comissão
-- era controlada fora do sistema.
--
-- O que cria:
--   contrato_intervenientes        quem participa, com CÓPIA dos dados
--                                  (mudar o cadastro depois não muda o
--                                  contrato) e as condições do repasse.
--   contrato_comissao_movimentos   recebimento parcial do 1º aluguel,
--                                  repasses e estornos. Só acrescenta:
--                                  erro se corrige com estorno.
--   contrato_geracoes.intervenientes_snapshot
--                                  foto do que foi para assinatura.
--   contrato_assinatura_signatarios: visualizado / recusado / obrigatório.
--
-- A situação do repasse (disponível, pago...) NÃO é gravada: sai do 1º
-- aluguel e dos movimentos, senão os dois divergem.
--
-- ESCRITA SÓ PELO SERVIDOR: as duas tabelas novas têm Pix e CPF/CNPJ. O
-- dono lê as suas pela RLS; gravar passa pelas actions, que conferem
-- posse, percentual, saldo e contrato assinado.
--
-- Idempotente: pode rodar mais de uma vez. Só acrescenta: nenhum contrato
-- existente muda. Rollback no fim do arquivo.
-- ─────────────────────────────────────────────────────────────────────

-- 1. CRECI no cadastro de pessoas, para reaproveitar o parceiro em outro contrato
ALTER TABLE pessoas ADD COLUMN IF NOT EXISTS creci TEXT;
ALTER TABLE pessoas ADD COLUMN IF NOT EXISTS creci_uf TEXT;

-- 2. Contrato: valor da comissão de intermediação e se o Pix sai no documento
ALTER TABLE contratos_locacao
  ADD COLUMN IF NOT EXISTS comissao_intermediacao_valor NUMERIC(12,2)
    CHECK (comissao_intermediacao_valor IS NULL OR comissao_intermediacao_valor >= 0);
ALTER TABLE contratos_locacao
  ADD COLUMN IF NOT EXISTS parceria_mostrar_pix BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN contratos_locacao.comissao_intermediacao_valor IS
  'v110: base da partilha com parceiros. NULL = calculada do aluguel e da taxa do contrato, sem seguro, IPTU, condomínio, multa ou juros.';

-- 3. Intervenientes
CREATE TABLE IF NOT EXISTS contrato_intervenientes (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contrato_id             UUID NOT NULL REFERENCES contratos_locacao(id) ON DELETE CASCADE,
  -- Só a origem do cadastro. Os dados abaixo são cópia.
  pessoa_id               UUID REFERENCES pessoas(id) ON DELETE SET NULL,
  ordem                   INTEGER NOT NULL DEFAULT 0,

  tipo_pessoa             TEXT NOT NULL CHECK (tipo_pessoa IN ('pf','pj')),
  nome                    TEXT NOT NULL,
  nome_fantasia           TEXT,
  cpf_cnpj                TEXT NOT NULL CHECK (cpf_cnpj ~ '^([0-9]{11}|[0-9]{14})$'),
  rg                      TEXT,
  creci                   TEXT,
  creci_uf                TEXT CHECK (creci_uf IS NULL OR creci_uf ~ '^[A-Z]{2}$'),
  representante_nome      TEXT,
  representante_cpf       TEXT CHECK (representante_cpf IS NULL OR representante_cpf ~ '^[0-9]{11}$'),
  telefone                TEXT,
  email                   TEXT,
  participacao            TEXT NOT NULL CHECK (participacao IN
                            ('corretor_parceiro','imobiliaria_parceira','representante_legal','anuente','outro')),
  participacao_descricao  TEXT,
  observacoes_internas    TEXT,
  assinatura_obrigatoria  BOOLEAN NOT NULL DEFAULT true,

  participa_comissao      BOOLEAN NOT NULL DEFAULT false,
  comissao_percentual     NUMERIC(5,2) NOT NULL DEFAULT 0
                            CHECK (comissao_percentual >= 0 AND comissao_percentual <= 100),
  pix_tipo                TEXT CHECK (pix_tipo IS NULL OR pix_tipo IN ('cpf','cnpj','email','telefone','aleatoria')),
  pix_chave               TEXT,
  beneficiario_nome       TEXT,
  beneficiario_documento  TEXT CHECK (beneficiario_documento IS NULL OR beneficiario_documento ~ '^([0-9]{11}|[0-9]{14})$'),
  -- Autorização expressa quando quem recebe não é o próprio interveniente.
  beneficiario_autorizado_em  TIMESTAMPTZ,
  beneficiario_autorizado_por UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  prazo_repasse_dias_uteis INTEGER CHECK (prazo_repasse_dias_uteis IS NULL OR prazo_repasse_dias_uteis BETWEEN 0 AND 90),
  observacoes_repasse     TEXT,

  repasse_cancelado_em    TIMESTAMPTZ,
  repasse_cancelado_motivo TEXT,
  -- Trava otimista: dois repasses ao mesmo tempo não passam do saldo.
  versao                  INTEGER NOT NULL DEFAULT 0,

  removido_em             TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (id, contrato_id),
  CHECK (participa_comissao OR comissao_percentual = 0),
  CHECK (tipo_pessoa <> 'pf' OR length(cpf_cnpj) = 11),
  CHECK (tipo_pessoa <> 'pj' OR length(cpf_cnpj) = 14)
);

CREATE INDEX IF NOT EXISTS idx_intervenientes_contrato ON contrato_intervenientes(contrato_id);
CREATE INDEX IF NOT EXISTS idx_intervenientes_user ON contrato_intervenientes(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_intervenientes_contrato_doc
  ON contrato_intervenientes(contrato_id, cpf_cnpj) WHERE removido_em IS NULL;

-- 4. Movimentos
CREATE TABLE IF NOT EXISTS contrato_comissao_movimentos (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contrato_id      UUID NOT NULL REFERENCES contratos_locacao(id) ON DELETE CASCADE,
  -- NULL só no recebimento parcial do 1º aluguel, que é do contrato todo.
  interveniente_id UUID,
  tipo             TEXT NOT NULL CHECK (tipo IN ('recebimento_parcial','repasse','estorno')),
  valor            NUMERIC(12,2) NOT NULL CHECK (valor > 0),
  data             DATE NOT NULL,
  documento_id     UUID REFERENCES contratos_documentos(id) ON DELETE SET NULL,
  estorna_id       UUID REFERENCES contrato_comissao_movimentos(id) ON DELETE CASCADE,
  observacao       TEXT,
  -- Gerada pela tela: clique duplo ou reenvio não vira dois lançamentos.
  chave            UUID NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

  FOREIGN KEY (interveniente_id, contrato_id)
    REFERENCES contrato_intervenientes(id, contrato_id) ON DELETE CASCADE,
  CHECK (tipo <> 'repasse' OR interveniente_id IS NOT NULL),
  CHECK (tipo <> 'recebimento_parcial' OR interveniente_id IS NULL),
  CHECK ((tipo = 'estorno') = (estorna_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_comissao_mov_contrato ON contrato_comissao_movimentos(contrato_id);
CREATE INDEX IF NOT EXISTS idx_comissao_mov_interveniente ON contrato_comissao_movimentos(interveniente_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_comissao_mov_chave ON contrato_comissao_movimentos(user_id, chave);
CREATE UNIQUE INDEX IF NOT EXISTS uq_comissao_mov_estorno
  ON contrato_comissao_movimentos(estorna_id) WHERE estorna_id IS NOT NULL;

-- 5. RLS: o dono só lê. Escrita pelo service-role, nas actions.
ALTER TABLE contrato_intervenientes ENABLE ROW LEVEL SECURITY;
ALTER TABLE contrato_comissao_movimentos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS intervenientes_owner_select ON contrato_intervenientes;
CREATE POLICY intervenientes_owner_select ON contrato_intervenientes
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS comissao_mov_owner_select ON contrato_comissao_movimentos;
CREATE POLICY comissao_mov_owner_select ON contrato_comissao_movimentos
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

REVOKE ALL ON contrato_intervenientes, contrato_comissao_movimentos FROM anon;
REVOKE INSERT, UPDATE, DELETE ON contrato_intervenientes, contrato_comissao_movimentos FROM authenticated;

-- 6. Foto dos intervenientes no documento enviado para assinatura
ALTER TABLE contrato_geracoes ADD COLUMN IF NOT EXISTS intervenientes_snapshot JSONB;
COMMENT ON COLUMN contrato_geracoes.intervenientes_snapshot IS
  'v110: intervenientes e partilha como estavam no envio/assinatura. Contrato em assinatura ou assinado usa isto, nunca o cadastro. NULL = sem intervenientes.';

-- 7. Assinatura eletrônica
ALTER TABLE contrato_assinatura_signatarios
  ADD COLUMN IF NOT EXISTS interveniente_id UUID REFERENCES contrato_intervenientes(id) ON DELETE SET NULL;
ALTER TABLE contrato_assinatura_signatarios ADD COLUMN IF NOT EXISTS obrigatorio BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE contrato_assinatura_signatarios ADD COLUMN IF NOT EXISTS convite_enviado_em TIMESTAMPTZ;
ALTER TABLE contrato_assinatura_signatarios ADD COLUMN IF NOT EXISTS visualizado_em TIMESTAMPTZ;
ALTER TABLE contrato_assinatura_signatarios ADD COLUMN IF NOT EXISTS recusado_em TIMESTAMPTZ;
ALTER TABLE contrato_assinatura_signatarios ADD COLUMN IF NOT EXISTS recusa_motivo TEXT;

ALTER TABLE contrato_assinatura_signatarios
  DROP CONSTRAINT IF EXISTS contrato_assinatura_signatarios_status_check;
ALTER TABLE contrato_assinatura_signatarios
  ADD CONSTRAINT contrato_assinatura_signatarios_status_check
  CHECK (status IN ('pendente','assinado','recusado'));

CREATE INDEX IF NOT EXISTS idx_signatarios_interveniente
  ON contrato_assinatura_signatarios(interveniente_id) WHERE interveniente_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';

-- ─────────────────────────────────────────────────────────────────────
-- ROLLBACK (rodar só para desfazer; apaga os intervenientes cadastrados)
--
-- UPDATE contrato_assinatura_signatarios SET status = 'pendente' WHERE status = 'recusado';
-- ALTER TABLE contrato_assinatura_signatarios DROP CONSTRAINT contrato_assinatura_signatarios_status_check;
-- ALTER TABLE contrato_assinatura_signatarios ADD CONSTRAINT contrato_assinatura_signatarios_status_check
--   CHECK (status IN ('pendente','assinado'));
-- ALTER TABLE contrato_assinatura_signatarios
--   DROP COLUMN interveniente_id, DROP COLUMN obrigatorio, DROP COLUMN convite_enviado_em,
--   DROP COLUMN visualizado_em, DROP COLUMN recusado_em, DROP COLUMN recusa_motivo;
-- ALTER TABLE contrato_geracoes DROP COLUMN intervenientes_snapshot;
-- DROP TABLE contrato_comissao_movimentos;
-- DROP TABLE contrato_intervenientes;
-- ALTER TABLE contratos_locacao DROP COLUMN comissao_intermediacao_valor, DROP COLUMN parceria_mostrar_pix;
-- ALTER TABLE pessoas DROP COLUMN creci, DROP COLUMN creci_uf;
-- NOTIFY pgrst, 'reload schema';
-- ─────────────────────────────────────────────────────────────────────
