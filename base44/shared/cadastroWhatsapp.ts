// ─── Atualiza Meus Clientes pelo que o cliente manda no WhatsApp (7206) ──────
// 22/12/2026 (autoatendimento):
//  - usa o cadastro ligado à conversa ou o do MESMO telefone (chave DDD + 8 dígitos);
//    nunca vincula por nome parecido nem pelo final do telefone;
//  - CNPJ e CEP são normalizados e validados; a consulta pública (BrasilAPI) é a mesma do
//    app (shared/cnpjPublico.ts) e falha de consulta NÃO vira dado inventado;
//  - só completa campos vazios: campo preenchido nunca é sobrescrito (conflito vai ao painel);
//  - CEP de entrega nunca entra por cima do endereço fiscal do CNPJ;
//  - documento completo nunca aparece em log, alerta ou confirmação.

import { chaveTelefone } from './cadastroCliente.ts';
import { nomeParaCadastro } from './conversaWaha.ts';
import { consultarCnpj as consultarCnpjPadrao, consultarCep as consultarCepPadrao } from './cnpjPublico.ts';
import { digitos, cnpjValido, extrairCnpj, extrairCep, formatarCep, mascararDocumento } from './documentoCliente.ts';

export type ResultadoCadastro = {
  clienteId: string;
  criou: boolean;
  atualizou: string[];
  conflito: string;
  aviso: string;
  pedir: string;
  cepEntrega: string;
};

const vazio = (v: any) => !String(v ?? '').trim();

async function clientesDoTenant(db: any, ownerId: string) {
  let todos: any[] = [];
  for (let skip = 0; skip < 10000; skip += 500) {
    const lote = await db.Cliente.filter({ fornecedor_id: ownerId }, '-created_date', 500, skip);
    todos = todos.concat(lote || []);
    if (!lote || lote.length < 500) break;
  }
  return todos;
}

/** Cadastro do contato: o ligado à conversa; senão o do mesmo telefone (chave completa). */
export async function clienteDoContato(db: any, ownerId: string, conversa: any, telefone: string) {
  if (conversa?.cliente_id) {
    const r = await db.Cliente.filter({ id: conversa.cliente_id, fornecedor_id: ownerId }, '-created_date', 1);
    if (r?.[0]) return r[0];
  }
  const chave = chaveTelefone(telefone);
  if (!chave) return null;
  const achado = (await clientesDoTenant(db, ownerId)).find((c: any) => c.ativo !== false && chaveTelefone(c.telefone) === chave) || null;
  if (achado) {
    await db.CRMConversa.update(conversa.id, { cliente_id: achado.id });
    conversa.cliente_id = achado.id;
  }
  return achado;
}

async function registrarCepEntrega(db: any, conversa: any, cep: string, dados: any) {
  const linha = `CEP de entrega informado pelo cliente: ${formatarCep(cep)}${dados?.cidade || dados?.estado ? ` (${[dados.cidade, dados.estado].filter(Boolean).join('/')})` : ''}.`;
  const atual = String(conversa.observacoes || '');
  if (atual.includes(linha)) return;
  const nova = [atual.trim(), linha].filter(Boolean).join('\n').slice(-1500);
  await db.CRMConversa.update(conversa.id, { observacoes: nova });
  conversa.observacoes = nova;
}

async function ligarConversa(db: any, conversa: any, clienteId: string) {
  if (conversa.cliente_id === clienteId) return;
  await db.CRMConversa.update(conversa.id, { cliente_id: clienteId });
  conversa.cliente_id = clienteId;
}

export async function atualizarCadastroDoContato(db: any, p: {
  ownerId: string; conversa: any; telefone: string; texto: string;
  consultarCnpj?: (d: string) => Promise<any>; consultarCep?: (c: string) => Promise<any>;
}): Promise<ResultadoCadastro> {
  const res: ResultadoCadastro = { clienteId: '', criou: false, atualizou: [], conflito: '', aviso: '', pedir: '', cepEntrega: '' };
  const texto = String(p.texto || '');
  if (!texto.trim()) return res;
  const consultarCnpj = p.consultarCnpj || consultarCnpjPadrao;
  const consultarCep = p.consultarCep || consultarCepPadrao;

  const docAchado = extrairCnpj(texto);
  const cepAchado = extrairCep(texto);
  if (!docAchado && !cepAchado) return res;

  let cliente: any = await clienteDoContato(db, p.ownerId, p.conversa, p.telefone);
  res.clienteId = cliente?.id || '';
  const nomeContato = nomeParaCadastro(p.conversa?.nome_contato || '');

  // ── CNPJ ──────────────────────────────────────────────────────────────────
  if (docAchado) {
    if (!docAchado.valido) {
      res.pedir = 'Confere o CNPJ? Não consegui validar os dígitos. Me manda só o CNPJ completo.';
      return res;
    }
    const cnpj = docAchado.cnpj;
    const todos = await clientesDoTenant(db, p.ownerId);
    const outro = todos.find((c: any) => c.id !== cliente?.id && c.ativo !== false && digitos(c.cpf_cnpj) === cnpj);
    if (outro) {
      res.conflito = `CNPJ ${mascararDocumento(cnpj)} já está no cadastro de "${outro.nome || 'outro cliente'}"; nada foi sobrescrito.`;
      return res;
    }
    if (cliente && !vazio(cliente.cpf_cnpj) && digitos(cliente.cpf_cnpj) !== cnpj) {
      res.conflito = `O cliente já tem o documento ${mascararDocumento(cliente.cpf_cnpj)} cadastrado; o CNPJ ${mascararDocumento(cnpj)} não sobrescreveu.`;
      return res;
    }

    let publico: any = null;
    try { publico = await consultarCnpj(cnpj); } catch { publico = null; }
    if (!publico) res.aviso = 'Consulta pública do CNPJ indisponível agora; cadastro salvo sem endereço.';

    if (!cliente) {
      const nome = publico?.razao_social || nomeContato;
      if (!nome) {
        res.pedir = 'Me manda o nome ou a razão social que eu completo seu cadastro.';
        return res;
      }
      const criado = await db.Cliente.create({
        fornecedor_id: p.ownerId,
        nome,
        cpf_cnpj: cnpj,
        telefone: digitos(p.telefone),
        endereco: publico?.endereco || '',
        cidade: publico?.cidade || '',
        estado: publico?.estado || '',
        cep: publico?.cep || '',
        ativo: true,
        observacoes: 'Cadastrado pelo WhatsApp (CNPJ informado pelo cliente).'
      });
      await ligarConversa(db, p.conversa, criado.id);
      res.clienteId = criado.id;
      res.criou = true;
      res.atualizou.push('cnpj', ...(publico ? ['endereco', 'cidade', 'estado', 'cep'] : []));
      cliente = criado;
    } else {
      const patch: Record<string, string> = {};
      if (vazio(cliente.cpf_cnpj)) patch.cpf_cnpj = cnpj;
      if (publico) {
        if (vazio(cliente.nome) && publico.razao_social) patch.nome = publico.razao_social;
        const fiscal: Array<[string, string]> = [
          ['endereco', publico.endereco], ['cidade', publico.cidade], ['estado', publico.estado], ['cep', publico.cep]
        ];
        const divergente = fiscal.filter(([k, v]) => v && !vazio(cliente[k]) && String(cliente[k]).trim() !== String(v).trim());
        if (divergente.length) {
          res.conflito = `O endereço do cadastro difere do endereço fiscal do CNPJ ${mascararDocumento(cnpj)}; mantive o cadastro atual (${divergente.map(([k]) => k).join(', ')}).`;
        }
        for (const [k, v] of fiscal) if (v && vazio(cliente[k])) patch[k] = v;
      }
      if (Object.keys(patch).length) {
        await db.Cliente.update(cliente.id, patch);
        cliente = { ...cliente, ...patch };
        res.atualizou.push(...Object.keys(patch));
      }
      await ligarConversa(db, p.conversa, cliente.id);
    }
  }

  // ── CEP ───────────────────────────────────────────────────────────────────
  if (cepAchado) {
    let dados: any = null;
    try { dados = await consultarCep(cepAchado); } catch { dados = null; }
    if (!dados) {
      if (!res.pedir) res.pedir = `Confere o CEP ${formatarCep(cepAchado)}? Me manda o CEP de entrega com 8 dígitos.`;
      return res;
    }
    if (cliente) {
      const pj = digitos(cliente.cpf_cnpj).length === 14;
      if (pj) {
        // CEP de entrega NUNCA entra por cima do endereço fiscal do CNPJ
        await registrarCepEntrega(db, p.conversa, cepAchado, dados);
        res.cepEntrega = formatarCep(cepAchado);
        return res;
      }
      const jaTem = !vazio(cliente.cep) || !vazio(cliente.cidade) || !vazio(cliente.estado);
      const igual = digitos(cliente.cep) === cepAchado;
      if (!jaTem) {
        const patch = { cep: formatarCep(cepAchado), cidade: dados.cidade || '', estado: dados.estado || '' };
        await db.Cliente.update(cliente.id, patch);
        res.atualizou.push('cep', 'cidade', 'estado');
        return res;
      }
      if (!igual) {
        res.conflito = `O cadastro já tem outro endereço (${[cliente.cidade, cliente.estado].filter(Boolean).join('/') || 'sem cidade'}); o CEP ${formatarCep(cepAchado)} não sobrescreveu.`;
        await registrarCepEntrega(db, p.conversa, cepAchado, dados);
        res.cepEntrega = formatarCep(cepAchado);
      }
      return res;
    }
    if (!nomeContato) {
      if (!res.pedir) res.pedir = 'Me manda seu nome completo que eu já deixo seu cadastro pronto.';
      return res;
    }
    const criado = await db.Cliente.create({
      fornecedor_id: p.ownerId,
      nome: nomeContato,
      telefone: digitos(p.telefone),
      cep: formatarCep(cepAchado),
      cidade: dados.cidade || '',
      estado: dados.estado || '',
      ativo: true,
      observacoes: 'Cadastrado pelo WhatsApp (CEP informado pelo cliente).'
    });
    await ligarConversa(db, p.conversa, criado.id);
    res.clienteId = criado.id;
    res.criou = true;
    res.atualizou.push('cep', 'cidade', 'estado');
  }
  return res;
}