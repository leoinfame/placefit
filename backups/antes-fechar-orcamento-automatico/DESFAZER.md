# Desfazer — fechamento do fluxo de orçamento automático (23/12/2026)

Ponto de restauração criado em 2026-12-23 23:10 (America/Sao_Paulo), antes das alterações.
Nada foi publicado; o rascunho ficou diferente da versão publicada até o dono mandar publicar.

## 1. Restaurar os arquivos alterados

Copie de volta para o mesmo caminho dentro do app:

- `base44/shared/vendedorLead.ts`
- `base44/shared/orcamentoGerente.ts`
- `base44/shared/composicaoOrcamento.ts`
- `base44/shared/cadastroWhatsapp.ts`
- `base44/shared/vendedorLead.test.ts`
- `base44/functions/crm-whatsapp-webhook/entry.ts`

Os demais arquivos da pasta (gatilhoLead.ts, botPausa.ts, freteCrm.js, pedidoPdfHtml.js,
orcamentoGerente.test.ts) foram copiados só como referência do estado anterior e não precisam ser restaurados.

## 2. Dados e segredos

- Nenhuma entidade, schema ou migração foi alterada; nenhum registro real foi criado ou apagado.
- O envio automático do orçamento completo e validado passa a valer por padrão no autoatendimento
  do WhatsApp 7206; para desligar sem mexer no código, use o segredo `CRM_ORCAMENTO_ENVIO_AUTOMATICO=off`
  (e `CRM_VENDEDOR=off` desliga todo o vendedor automático).
- Nenhum segredo novo é obrigatório.
- Para voltar ao comportamento anterior (PDF só com aprovação manual), restaure os arquivos do item 1.
