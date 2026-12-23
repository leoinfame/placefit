# Desfazer — autoatendimento WhatsApp 7206 (22/12/2026)

Tudo aqui é reversível sem tocar no banco. Nada foi publicado.

## 1. Voltar os arquivos que existiam antes (copiar do backup)

Para cada arquivo abaixo, copie `backups/antes-autoatendimento-whatsapp/<caminho>` de volta para `<caminho>`:

- base44/shared/vendedorLead.ts
- base44/shared/funilAutomatico.ts
- base44/shared/gatilhoLead.ts
- base44/shared/orcamentoGerente.ts
- base44/functions/crm-whatsapp-webhook/entry.ts
- base44/functions/crm-companion/entry.ts
- base44/shared/vendedorLead.test.ts
- base44/shared/gatilhoLead.test.ts
- src/lib/crmEtapas.js
- src/components/crm/funil/etapasFunil.js
- src/lib/gamificacaoFiltros.js

## 2. Apagar os arquivos novos

- base44/shared/documentoCliente.ts
- base44/shared/cadastroWhatsapp.ts
- base44/shared/autoatendimento.test.ts

## 3. Ajustes manuais que não têm cópia no backup

- base44/shared/travasOrcamento.test.ts: trocar `d.acao === 'revisar'` de volta por `d.acao === 'escalar'`.
- base44/shared/orcamentoGerente.test.ts: não foi alterado; o CEP gravado no cadastro do orçamento passou a sair formatado (30710-290), igual ao cadastro do WhatsApp.

## 4. Dados

Nenhum schema foi alterado e nenhum registro foi migrado. A única escrita automática é a
etapa "Aguardando resposta à automática" em CRMEtapa, criada na próxima abertura do CRM
para cada conta que ainda não a tem (as demais etapas não são tocadas).
Se quiser removê-la depois: CRM → Configuração → a etapa é do sistema (não tem lixeira);
para desativar sem apagar, marque `ativo = false` no registro dela.
