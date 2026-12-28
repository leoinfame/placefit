# Checkpoint de investigação — data fixa e llms.txt do site MuscularFit

Data: 28/12/2026
Nenhum código do app PlaceFit, produto ou preço foi alterado nesta etapa.

## Evidências ao vivo

- `https://muscularfit.com.br/` responde com `server: hcdn`, `platform: hostinger`, `panel: hpanel` — não é servido pelo Base44.
- Páginas de produto são HTML estático no Hostinger. Exemplo:
  - `https://muscularfit.com.br/produtos/anilha-vazada-pintada.html`
    - `last-modified: Sun, 06 Dec 2026 06:11:44 GMT`
    - contém `preços conferidos em 06/12/2026` no bloco de compra
    - contém `conferida em 06/12/2026` na tabela
    - contém `consultada em 06/12/2026` na fonte
    - JSON-LD Product/AggregateOffer não tem `dateModified` nem `priceValidUntil`
  - `https://muscularfit.com.br/produtos/kit-halter-sextavado-injetado-suporte.html`
    - também contém `preços conferidos em 06/12/2026`
- Home:
  - `last-modified: Mon, 28 Dec 2026 01:11:03 GMT`
  - ainda contém `conferida em 06/12/2026` no bloco de tabela de fábrica.
- Categoria `https://muscularfit.com.br/categorias/anilhas.html`:
  - `last-modified: Mon, 28 Dec 2026 01:11:18 GMT`
  - não contém a data no HTML.
- `https://muscularfit.com.br/llms.txt`:
  - `content-type: text/plain` sem `charset=utf-8`
  - `last-modified: Fri, 10 Jul 2026 11:01:56 GMT`
  - bytes são UTF-8 válidos (`Cl\xc3\xa1udio`), mas sem charset no header clientes que assumem Latin-1 exibem `ClÃ¡udio`
  - não contém data de atualização.
- `https://muscularfit.com.br/sitemap.xml`:
  - `last-modified: Mon, 28 Dec 2026 00:11:05 GMT`
  - 1.015 URLs; 85 páginas `/produtos/` com `lastmod` 2026-12-06; datas de `lastmod` são de build/arquivo, não de sincronização real.
- `https://muscularfit.com.br/assets/loja.js`:
  - comentário: `Páginas e assets/loja-dados.json são gerados por scripts/gerar_loja.py.`
  - o JS consulta `getStoreData` ao vivo para preços da vitrine/loja, mas não reescreve o texto de data nas páginas de produto.
  - o gerador `scripts/gerar_loja.py` não existe neste repositório PlaceFit.

## Diagnóstico

1. O site `muscularfit.com.br` é estático, hospedado na Hostinger, fora deste app Base44.
2. O texto `06/12/2026` está embutido no HTML gerado pelo gerador externo; não vem de `getStoreData`, `fichaPublica` ou de qualquer função deste repositório.
3. A sincronização em tempo real existe apenas para a vitrine via JS (`loja.js` + `getStoreData`); as páginas `/produtos/*.html` continuam com preço/tabela/data do último build em que foram reescritas.
4. `llms.txt` também é arquivo estático gerado fora deste repositório; o encoding está correto no arquivo, mas falta charset no header de resposta.
5. Para corrigir produto, categoria, home, llms.txt, sitemap e JSON-LD é necessário editar o gerador/fonte do site (ou os arquivos no Hostinger) e republicar o site. Este repositório não contém esses arquivos.
