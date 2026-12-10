/**
 * T7 de 2026-12-07-problema-conhecido-e-historico-do-chamado — a tela de problemas conhecidos.
 *
 * Protege: a ordem que o backend manda (a tela não reordena), as contagens, o filtro por
 * estado com padrão `aberto`, o vocabulário vindo da rota, as ações do detalhe, o 409
 * `estado_mudou` que mantém o formulário, e a leitura que falha nunca virar lista vazia.
 *
 * Rodar:  npx vitest run src/pages/SupportIssues.test.jsx
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import api from '@/services/api';
import SupportIssues from './SupportIssues';
import { formatUtcDateTime } from '@/utils/format';

// Um projeto que a tela nao conhece: se ele aparece no seletor, o vocabulario veio da rota.
const VOCAB = {
  classes: ['bug', 'limite', 'cliente'],
  estados: ['aberto', 'corrigido', 'encerrado'],
  motivos: ['resolvido', 'duplicado', 'descartado'],
  tipos_nota: ['triagem', 'nota', 'pendencia'],
  projetos: ['retrobatnew', 'ProjetoNovoDoVocabulario'],
  // Um nome que a tela nao conhece: se aparece no seletor, a lista de origens veio da rota.
  origens: { produto: ['retrobatnew', 'xbox-360-companion'], agente: ['XBOX360_AGENT', 'AgenteNovoDoVocabulario'] },
  projeto_para_produto: { retrobatnew: 'retrobatnew' },
};

function problema(extra = {}) {
  return {
    id: 1, titulo: 'p', classe: 'bug', estado: 'aberto', prioridade: 'P3', chamados: 0, nao_fechados: 0,
    clientes: 0, chamados_com_reembolso: 0, bugs: 0, mais_antigo: null, ultima_abertura: null, ...extra,
  };
}

// A ordem em que o backend manda (P1, P2, P3) -- nao a ordem dos ids.
const LISTA = [
  problema({ id: 3, titulo: 'Reembolso por tela preta', origem_tipo: 'agente', origem: 'XBOX360_AGENT', prioridade: 'P1', chamados: 3, nao_fechados: 2, clientes: 3, chamados_com_reembolso: 1, bugs: 2, ultima_abertura: 'Mon, 07 Dec 2026 12:00:00 GMT' }),
  problema({ id: 1, titulo: 'Download lento', prioridade: 'P2', chamados: 1, nao_fechados: 1, clientes: 1, bugs: 1, ultima_abertura: 'Fri, 04 Dec 2026 09:00:00 GMT' }),
  problema({ id: 5, titulo: 'Sem chamado ainda', prioridade: 'P3' }),
];

function detalhe(extra = {}) {
  return {
    id: 3, titulo: 'Reembolso por tela preta', classe: 'bug', estado: 'aberto', estado_em: null,
    versao_corrigida: null, motivo_encerramento: null, sobrevivente_id: null, criado_por: 'luis@x.com',
    criado_em: 'Mon, 30 Nov 2026 10:00:00 GMT', prioridade: 'P1',
    contagens: { chamados: 3, nao_fechados: 2, clientes: 3, chamados_com_reembolso: 1 },
    orientacao: { texto: 'pedir a versão do app', autor: 'luis@x.com', criado_em: 'Tue, 01 Dec 2026 09:00:00 GMT' },
    bugs: [{ projeto: 'retrobatnew', bug_ref: 'docs/bugs/2026-12-01-tela-preta.md' }],
    chamados: [
      { id: 520, status: 'aberto', aberto_em: 'Mon, 07 Dec 2026 12:00:00 GMT', lid: 'a@lid', reembolso: 1, ligado_por: 'skill:triagem-chamados', ligado_em: 'Mon, 07 Dec 2026 13:00:00 GMT' },
      { id: 401, status: 'fechado', aberto_em: 'Sun, 01 Nov 2026 10:00:00 GMT', lid: 'b@lid', reembolso: 0, ligado_por: 'luis@x.com', ligado_em: 'Sun, 01 Nov 2026 12:00:00 GMT' },
    ],
    historico: [
      { id: 2, tipo: 'orientacao', de: null, para: null, versao: null, motivo: null, sobrevivente_id: null, texto: 'pedir a versão do app', autor: 'luis@x.com', criado_em: 'Tue, 01 Dec 2026 09:00:00 GMT' },
      { id: 1, tipo: 'estado', de: null, para: 'aberto', versao: null, motivo: null, sobrevivente_id: null, texto: null, autor: 'luis@x.com', criado_em: 'Mon, 30 Nov 2026 10:00:00 GMT' },
    ],
    ...extra,
  };
}

function montarApi({ lista = LISTA, truncado = false, det = detalhe(), vocab = VOCAB } = {}) {
  api.get.mockImplementation((url) => {
    if (url === '/admin/wpp/issues/vocabulario') {
      return vocab instanceof Error ? Promise.reject(vocab) : Promise.resolve({ data: vocab });
    }
    if (url.startsWith('/admin/wpp/issues?')) {
      return lista instanceof Error ? Promise.reject(lista) : Promise.resolve({ data: { items: lista, truncado } });
    }
    if (/^\/admin\/wpp\/issues\/\d+$/.test(url)) {
      return det instanceof Error ? Promise.reject(det) : Promise.resolve({ data: det });
    }
    return Promise.resolve({ data: {} });
  });
  api.post.mockResolvedValue({ data: { success: true, mudou: true } });
  api.delete.mockResolvedValue({ data: { success: true, mudou: true } });
}

function urlsDaLista() {
  return api.get.mock.calls.map(([u]) => u).filter((u) => u.startsWith('/admin/wpp/issues?'));
}

function erro500() {
  return Object.assign(new Error('500'), { response: { status: 500, data: { erro: 'Erro ao consultar os problemas.' } } });
}

async function abrirDetalhe() {
  await userEvent.click(await screen.findByRole('button', { name: '#3' }));
  return screen.findByText('Chamado #520');
}

function secao(titulo) {
  return screen.getByRole('heading', { name: titulo }).closest('section');
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('lista', () => {
  it('lista_problemas_na_ordem_com_contagens', async () => {
    montarApi();
    render(<SupportIssues />);
    await screen.findByText('Reembolso por tela preta');

    // Padrao `aberto`.
    expect(urlsDaLista()[0]).toBe('/admin/wpp/issues?estado=aberto');

    const linhas = screen.getAllByRole('row').slice(1);
    expect(linhas.map((tr) => within(tr).getAllByRole('cell')[0].textContent)).toEqual(['#3', '#1', '#5']);

    const p1 = within(linhas[0]).getAllByRole('cell').map((td) => td.textContent);
    expect(p1).toEqual([
      '#3', 'Reembolso por tela preta', 'agenteXBOX360_AGENT', 'bug', 'aberto', 'P1', '2/3', '3', '1', '2',
      formatUtcDateTime('Mon, 07 Dec 2026 12:00:00 GMT'),
    ]);
    expect(within(linhas[2]).getAllByRole('cell')[10].textContent).toBe('—');
    expect(screen.queryByText(/lista incompleta/)).not.toBeInTheDocument();
  });

  it('o filtro troca o estado pedido, e as opções vêm do vocabulário', async () => {
    montarApi();
    render(<SupportIssues />);
    await screen.findByText('Reembolso por tela preta');

    const filtro = screen.getByLabelText('Estado');
    await waitFor(() => expect(within(filtro).getAllByRole('option').map((o) => o.value))
      .toEqual(['aberto', 'corrigido', 'encerrado', 'todos']));
    await userEvent.selectOptions(filtro, 'todos');
    await waitFor(() => expect(urlsDaLista().at(-1)).toBe('/admin/wpp/issues?estado=todos'));
  });

  it('truncado: a tela diz que a lista está incompleta e sem ordem garantida', async () => {
    montarApi({ truncado: true });
    render(<SupportIssues />);
    expect(await screen.findByText(/lista incompleta e sem ordem garantida/)).toBeInTheDocument();
  });

  it('criar problema manda título e classe, e abre o problema criado', async () => {
    montarApi();
    api.post.mockResolvedValue({ data: { success: true, id: 3 } });
    render(<SupportIssues />);
    await screen.findByText('Reembolso por tela preta');

    await userEvent.type(screen.getByLabelText('Título do problema novo'), 'Tela preta no Xenia');
    await userEvent.selectOptions(screen.getByLabelText('Classe'), 'bug');
    await userEvent.click(screen.getByRole('button', { name: 'Criar problema' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/issues', { titulo: 'Tela preta no Xenia', classe: 'bug' }));
    expect(await screen.findByText('Chamado #520')).toBeInTheDocument();
  });
});

describe('origem', () => {
  it('mostra a coluna Origem com tipo e nome', async () => {
    montarApi();
    render(<SupportIssues />);
    await screen.findByText('Reembolso por tela preta');

    const cabecalho = screen.getAllByRole('columnheader').map((th) => th.textContent);
    expect(cabecalho.slice(0, 4)).toEqual(['Nº', 'Título', 'Origem', 'Classe']);
    const celula = within(screen.getAllByRole('row')[1]).getAllByRole('cell')[2];
    expect(within(celula).getByText('agente')).toBeInTheDocument();
    expect(within(celula).getByText('XBOX360_AGENT')).toBeInTheDocument();
  });

  it('problema sem origem mostra —', async () => {
    montarApi();
    render(<SupportIssues />);
    await screen.findByText('Reembolso por tela preta');
    const linhas = screen.getAllByRole('row').slice(1);
    expect(within(linhas[1]).getAllByRole('cell')[2].textContent).toBe('—');
    expect(within(linhas[2]).getAllByRole('cell')[2].textContent).toBe('—');
  });

  it('criar com origem manda o par do vocabulário', async () => {
    montarApi();
    api.post.mockResolvedValue({ data: { success: true, id: 3 } });
    render(<SupportIssues />);
    await screen.findByText('Reembolso por tela preta');

    const seletor = await screen.findByLabelText('Origem do problema novo');
    expect(within(seletor).getByRole('option', { name: 'AgenteNovoDoVocabulario' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Título do problema novo'), 'Companion trava');
    await userEvent.selectOptions(screen.getByLabelText('Classe'), 'bug');
    await userEvent.selectOptions(seletor, 'produto|xbox-360-companion');
    await userEvent.click(screen.getByRole('button', { name: 'Criar problema' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/issues',
      { titulo: 'Companion trava', classe: 'bug', origem_tipo: 'produto', origem: 'xbox-360-companion' }));
  });

  it('backend sem origens no vocabulário: sem seletor, coluna com —', async () => {
    const { origens, ...semOrigens } = VOCAB;
    montarApi({ vocab: semOrigens, lista: [problema({ id: 5, titulo: 'Sem origem' })] });
    render(<SupportIssues />);
    await screen.findByText('Sem origem');
    expect(origens).toBeTruthy();
    expect(screen.queryByLabelText('Origem do problema novo')).not.toBeInTheDocument();
    expect(within(screen.getAllByRole('row')[1]).getAllByRole('cell')[2].textContent).toBe('—');
  });

  it('trocar a origem no detalhe manda POST .../origem e mantém o campo em falha', async () => {
    montarApi({
      det: detalhe({
        origem_tipo: 'agente', origem: 'XBOX360_AGENT',
        historico: [{ id: 9, tipo: 'origem', de: null, para: null, versao: null, motivo: null, sobrevivente_id: null, texto: '— -> agente:XBOX360_AGENT', autor: 'skill:triagem-chamados', criado_em: 'Tue, 08 Dec 2026 09:00:00 GMT' }],
      }),
    });
    api.post.mockRejectedValue({ response: { status: 400, data: { success: false, erro: 'invalido', campo: 'origem', motivo: 'fora da lista de produto' } } });
    render(<SupportIssues />);
    await abrirDetalhe();

    expect(within(secao('Origem')).getByText('XBOX360_AGENT', { selector: 'span' })).toBeInTheDocument();
    expect(within(secao('Histórico')).getAllByRole('listitem')[0].textContent)
      .toMatch(/origem.*— -> agente:XBOX360_AGENT.*por skill:triagem-chamados/);

    await userEvent.selectOptions(screen.getByLabelText('Nova origem'), 'produto|retrobatnew');
    await userEvent.click(screen.getByRole('button', { name: 'Trocar origem' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/issues/3/origem',
      { origem_tipo: 'produto', origem: 'retrobatnew' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Recusado: origem fora da lista de produto.');
    expect(screen.getByLabelText('Nova origem')).toHaveValue('produto|retrobatnew');
  });
});

describe('detalhe', () => {
  it('detalhe_do_problema_mostra_e_edita', async () => {
    montarApi();
    render(<SupportIssues />);
    await abrirDetalhe();

    // Mostra: chamados com status, bugs, orientacao e historico.
    const chamados = secao('Chamados ligados');
    expect(within(chamados).getByText('Chamado #401')).toBeInTheDocument();
    expect(within(chamados).getByText('Fechado')).toBeInTheDocument();
    expect(within(chamados).getByText('Aberto')).toBeInTheDocument();
    expect(within(secao('Bugs')).getByText('retrobatnew:docs/bugs/2026-12-01-tela-preta.md')).toBeInTheDocument();
    expect(within(secao('Orientação')).getByText('pedir a versão do app')).toBeInTheDocument();
    const historico = within(secao('Histórico')).getAllByRole('listitem').map((li) => li.textContent);
    expect(historico[0]).toMatch(/orientacao.*pedir a versão do app.*por luis@x\.com/);
    expect(historico[1]).toMatch(/estado.*— → aberto/);

    // Edita: estado (com o estado lido), orientacao, bug, ligar e desligar.
    await userEvent.selectOptions(screen.getByLabelText('Novo estado'), 'corrigido');
    await userEvent.type(screen.getByLabelText('Versão corrigida'), '1.0.9');
    await userEvent.click(screen.getByRole('button', { name: 'Mudar estado' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/issues/3/estado',
      { estado: 'corrigido', estado_lido: 'aberto', versao: '1.0.9' }));

    await userEvent.type(screen.getByLabelText('Nova orientação'), 'oferecer a versão nova');
    await userEvent.click(screen.getByRole('button', { name: 'Gravar orientação' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/issues/3/orientacao', { texto: 'oferecer a versão nova' }));

    const projeto = screen.getByLabelText('Projeto do bug');
    expect(within(projeto).getByRole('option', { name: 'ProjetoNovoDoVocabulario' })).toBeInTheDocument();
    await userEvent.selectOptions(projeto, 'retrobatnew');
    await userEvent.type(screen.getByLabelText('Caminho do bug doc'), 'docs/bugs/outro.md');
    await userEvent.click(screen.getByRole('button', { name: 'Associar bug' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/issues/3/bugs', { projeto: 'retrobatnew', bug: 'docs/bugs/outro.md' }));

    await userEvent.type(screen.getByLabelText('Número do chamado'), '600');
    await userEvent.click(screen.getByRole('button', { name: 'Ligar chamado' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/issues/3/tickets', { ticket_id: 600 }));

    await userEvent.click(screen.getByRole('button', { name: 'Desligar o chamado #401' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/admin/wpp/issues/3/tickets/401'));
  });

  it('encerrar como duplicado manda o motivo e o sobrevivente', async () => {
    montarApi();
    render(<SupportIssues />);
    await abrirDetalhe();
    await userEvent.selectOptions(screen.getByLabelText('Novo estado'), 'encerrado');
    await userEvent.selectOptions(screen.getByLabelText('Motivo'), 'duplicado');
    await userEvent.type(screen.getByLabelText('Problema sobrevivente'), '#1');
    await userEvent.click(screen.getByRole('button', { name: 'Mudar estado' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/issues/3/estado',
      { estado: 'encerrado', estado_lido: 'aberto', motivo: 'duplicado', sobrevivente_id: 1 }));
  });

  it('409 estado_mudou mostra o estado atual e mantém o formulário', async () => {
    montarApi();
    api.post.mockRejectedValue({ response: { status: 409, data: { success: false, erro: 'estado_mudou', estado_atual: 'corrigido' } } });
    render(<SupportIssues />);
    await abrirDetalhe();

    await userEvent.selectOptions(screen.getByLabelText('Novo estado'), 'corrigido');
    await userEvent.type(screen.getByLabelText('Versão corrigida'), '1.0.9');
    await userEvent.click(screen.getByRole('button', { name: 'Mudar estado' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('mudou o estado para "corrigido"');
    expect(screen.getByLabelText('Novo estado')).toHaveValue('corrigido');
    expect(screen.getByLabelText('Versão corrigida')).toHaveValue('1.0.9');
  });

  it('409 bug_de_outro_problema diz qual problema é o dono, e mantém o caminho', async () => {
    montarApi();
    api.post.mockRejectedValue({ response: { status: 409, data: { success: false, erro: 'bug_de_outro_problema', issue_id: 1 } } });
    render(<SupportIssues />);
    await abrirDetalhe();
    await userEvent.selectOptions(screen.getByLabelText('Projeto do bug'), 'retrobatnew');
    await userEvent.type(screen.getByLabelText('Caminho do bug doc'), 'docs/bugs/outro.md');
    await userEvent.click(screen.getByRole('button', { name: 'Associar bug' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('problema #1');
    expect(screen.getByLabelText('Caminho do bug doc')).toHaveValue('docs/bugs/outro.md');
  });
});

describe('erro de leitura', () => {
  it('erro_de_leitura_nao_vira_lista_vazia', async () => {
    montarApi({ lista: erro500() });
    render(<SupportIssues />);
    expect(await screen.findByText(/Falha ao ler os problemas/)).toBeInTheDocument();
    expect(screen.queryByText('Nenhum problema neste estado.')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('o detalhe que não lê diz isso, sem mostrar seções vazias', async () => {
    montarApi({ det: erro500() });
    render(<SupportIssues />);
    await userEvent.click(await screen.findByRole('button', { name: '#3' }));
    expect(await screen.findByText('Falha ao ler o problema.')).toBeInTheDocument();
    expect(screen.queryByText('nenhum chamado ligado')).not.toBeInTheDocument();
    expect(screen.queryByText('nenhum bug associado')).not.toBeInTheDocument();
  });

  it('o vocabulário que não lê é avisado', async () => {
    montarApi({ vocab: erro500() });
    render(<SupportIssues />);
    expect(await screen.findByText(/Falha ao ler o vocabulário/)).toBeInTheDocument();
  });
});
