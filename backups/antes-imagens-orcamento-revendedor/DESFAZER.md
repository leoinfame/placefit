# Desfazer — imagens de produto e assistente do revendedor no WhatsApp (CRM 7206)

Ponto de restauração criado em 2026-12-22 23:28 (America/Sao_Paulo), antes das alterações.

## 1. Restaurar os arquivos alterados

Copie cada arquivo de `backups/antes-imagens-orcamento-revendedor/base44/...` de volta para o mesmo caminho dentro do app:

- `base44/functions/crm-whatsapp-webhook/entry.ts`
- `base44/shared/vendedorLead.ts`
- `base44/shared/orcamentoGerente.ts`
- `base44/shared/cardProduto.ts`
- `base44/shared/catalogoRespondedor.ts`
- `base44/shared/gatilhoLead.ts`
- `base44/shared/pdfGerente.ts`
- `base44/shared/gerenteRespondedor.ts`
- `base44/shared/respondedorLeo.ts`
- `base44/shared/protecaoReentrega.ts`

## 2. Apagar os arquivos novos

- `base44/shared/imagemProduto.ts`
- `base44/shared/assistenteRevendedor.ts`
- `base44/shared/imagemProduto.test.ts`
- `base44/shared/assistenteRevendedor.test.ts`

## 3. Dados e segredos

- Nenhuma entidade, schema ou migração foi alterada; nenhum registro foi criado ou apagado.
- O gerador de ilustração por IA fica DESLIGADO por padrão (só liga com o segredo `CRM_IMAGEM_IA=on`). Para desligar todo o fluxo de imagem, use `CRM_IMAGEM_PRODUTO=off`.
- O assistente do revendedor usa o vínculo já verificado (`VinculoGerenteWhatsApp`); nenhum vínculo novo é criado por ele.
