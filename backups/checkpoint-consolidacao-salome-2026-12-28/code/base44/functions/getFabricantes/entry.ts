import { createClientFromRequest } from 'npm:@base44/sdk@0.8.6';

// Item 005 (aprovado pelo Sr. Leo em 14/10 16:18; executado em 16/10/2026):
// a lista de fabricantes passa a vir da ENTIDADE Fabricante (aprovado=true e ativo=true),
// e nao mais da entidade User. Fabricante aprovado aparece MESMO SEM conta de usuario.
// Fabricante de teste (aprovado=false) nao aparece, mesmo que o User dele esteja aprovado.
// Saida normalizada para as telas: id = ID da entidade Fabricante; empresa/full_name = nome comercial.
// legacy_id = user_id (quando existir) para manter dados antigos gravados com o ID do usuario
// (acordos de comissao, base de conhecimento e historico do agente).
Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);

        const user = await base44.auth.me();
        if (!user) {
            return Response.json({ error: 'Não autorizado' }, { status: 401 });
        }

        const [lista, acordos, todosFabricantes] = await Promise.all([
            base44.asServiceRole.entities.Fabricante.filter(
                { aprovado: true, ativo: true }, 'nome_fantasia', 5000
            ),
            base44.asServiceRole.entities.AcordoFabricante.list(),
            base44.asServiceRole.entities.Fabricante.list(),
        ]);

        const norm = (s: any) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const fabPorId: Record<string, any> = {};
        for (const f of todosFabricantes) if (f?.id) fabPorId[f.id] = f;

        // Acordo ativo de comissao por fabricante (a entidade AcordoFabricante e admin-only;
        // o revendedor so precisa do percentual para o selo "Comissao: X%").
        // Casa pelo id do Fabricante, user_id, CNPJ ou nome normalizado (existem cadastros
        // duplicados do mesmo fabricante com o acordo apontando para o id antigo).
        const comissaoPorChave: Record<string, any> = {};
        for (const a of acordos) {
            if (!a || a.ativo === false) continue;
            if (a.tipo_remuneracao !== 'comissao') continue;
            const fab = fabPorId[a.fabricante_id] || {};
            const chaves = [
                a.fabricante_id && `id:${a.fabricante_id}`,
                fab.user_id && `user:${fab.user_id}`,
                norm(fab.cnpj) && `cnpj:${norm(fab.cnpj)}`,
                norm(fab.razao_social) && `nome:${norm(fab.razao_social)}`,
                norm(fab.nome_fantasia) && `nome:${norm(fab.nome_fantasia)}`,
                norm(a.fabricante_nome) && `nome:${norm(a.fabricante_nome)}`,
            ].filter(Boolean) as string[];
            for (const k of chaves) {
                const prev = comissaoPorChave[k];
                if (!prev || String(a.updated_date || '') > String(prev.updated_date || '')) {
                    comissaoPorChave[k] = a;
                }
            }
        }

        // 16/12/2026: a logo costuma ser salva no perfil do usuario (Perfil / tela de usuarios),
        // e nao no cadastro de Fabricante. Quando o cadastro estiver sem logo, usa a do usuario vinculado.
        const userIds = lista.filter((f: any) => !f.logomarca && f.user_id).map((f: any) => f.user_id);
        const logoDoUsuario: Record<string, string> = {};
        if (userIds.length) {
            try {
                const users = await base44.asServiceRole.entities.User.filter({ id: { $in: userIds } }, null, 5000);
                for (const u of users) if (u?.logomarca) logoDoUsuario[u.id] = u.logomarca;
            } catch (e) {
                console.error('Falha ao buscar logos dos usuarios:', e);
            }
        }

        const fabricantes = lista.map((f: any) => {
            const nome = (f.nome_fantasia || f.razao_social || '').trim();
            return {
                id: f.id,
                fabricante_id: f.id,
                user_id: f.user_id || null,
                legacy_id: f.user_id || f.id,
                empresa: nome,
                full_name: nome,
                nome_fantasia: f.nome_fantasia || '',
                razao_social: f.razao_social || '',
                cnpj: f.cnpj || '',
                email: f.email || '',
                whatsapp: f.whatsapp || '',
                telefone: f.telefone || '',
                site: f.site || '',
                endereco: f.endereco || '',
                cidade: f.cidade || '',
                estado: f.estado || '',
                logomarca: f.logomarca || (f.user_id && logoDoUsuario[f.user_id]) || '',
                historia_empresa: f.historia_empresa || '',
                formas_pagamento: f.formas_pagamento || '',
                condicoes_pagamento: f.condicoes_pagamento || '',
                prazo_entrega: f.prazo_entrega || '',
                prazo_producao: f.prazo_producao || '',
                informacoes_frete: f.informacoes_frete || '',
                politica_troca: f.politica_troca || '',
                instrucoes_agente_ia: f.instrucoes_agente_ia || '',
                comissao_percentual: (() => {
                    const chaves = [
                        `id:${f.id}`,
                        f.user_id && `user:${f.user_id}`,
                        norm(f.cnpj) && `cnpj:${norm(f.cnpj)}`,
                        norm(f.razao_social) && `nome:${norm(f.razao_social)}`,
                        norm(f.nome_fantasia) && `nome:${norm(f.nome_fantasia)}`,
                    ].filter(Boolean) as string[];
                    const acordo = chaves.map(k => comissaoPorChave[k]).find(Boolean);
                    return acordo ? Number(acordo.percentual) : null;
                })(),
                tipo_usuario: 'fabricante',
                aprovado: true,
            };
        }).sort((a: any, b: any) => a.empresa.localeCompare(b.empresa, 'pt-BR'));

        return Response.json({ fabricantes });
    } catch (error) {
        console.error('Erro ao buscar fabricantes:', error);
        return Response.json({
            error: 'Erro ao buscar fabricantes',
            details: error.message
        }, { status: 500 });
    }
});