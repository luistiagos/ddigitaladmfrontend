/**
 * T6 — a tela de Chamados de suporte.
 *
 * O que estes testes protegem é o PONTO da tela (design §2.6): cada situação tem a sua
 * frase, e as três que afirmam demais nunca podem aparecer no lugar errado —
 * "nenhuma compra" por uma consulta que falhou, "acesso não entregue" por uma leitura que
 * falhou, e "não declarado" por um motivo que ninguém verificou.
 *
 * Spec: docs/modules/chatbot-whatsapp/changes/2026-09-05-painel-de-escalonamentos-do-suporte/
 *
 * Rodar:  npx vitest run src/pages/SupportTickets.test.jsx
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import api from '@/services/api';
import SupportTickets from './SupportTickets';
import { formatUtcDateTime } from '@/utils/format';

function chamado(extra = {}) {
  return {
    id: 7,
    lid: '111@lid',
    status: 'aberto',
    aberto_em: '2026-09-17 12:45:00',
    origem_agente: 'XBOX360_AGENT',
    msg_abertura: 'o jogo nao abre no pc',
    telefone: '5511988887777',
    email: 'cliente@x.com',
    wa_link: 'https://wa.me/5511988887777',
    compras_status: 'ok',
    compras_busca: 'tel:5511988887777; emails:cliente@x.com',
    pacote_ids: '7',
    pacote_json: '[{"id": 7, "title": "Multijogos Xbox 360"}]',
    acesso_entregue: 1,
    enriquecido_em: '2026-09-17 12:50:00',
    reembolso: 0,
    reembolso_motivo: null,
    reembolso_confirmado: null,
    resumo_status: 'pendente',
    resumo_problema: null,
    resumo_onde: null,
    resumo_motivo_reembolso: null,
    parado: false,
    cliente_esperando: true,
    agente_atual: 'HUMAN_PENDING',
    nao_tocar: false,
    consultas: [],
    consultas_erro: false,
    ...extra,
  };
}

/** Respostas padrão das 4 chamadas que a tela faz ao abrir. */
function montarApi({ items = [chamado()], detalhe = null, eventos = [], config = { enabled: false, daily_cap: 25 }, memoria = null } = {}) {
  api.get.mockImplementation((url) => {
    // `memoria`: o corpo da porta 4, ou um Error para a leitura que falha. Sem ela, `{}`.
    if (/\/admin\/wpp\/tickets\/\d+\/memoria$/.test(url)) {
      return memoria instanceof Error ? Promise.reject(memoria) : Promise.resolve({ data: memoria || {} });
    }
    if (url.startsWith('/admin/items')) return Promise.resolve({ data: { items: [{ id: 7, title: 'Multijogos Xbox 360' }] } });
    if (url.startsWith('/admin/wpp/tickets/summary-config')) return Promise.resolve({ data: config });
    if (/\/admin\/wpp\/tickets\/\d+\/events/.test(url)) return Promise.resolve({ data: { items: eventos } });
    if (/\/admin\/wpp\/tickets\/\d+$/.test(url)) return Promise.resolve({ data: detalhe || items[0] });
    if (url.startsWith('/admin/wpp/tickets?')) return Promise.resolve({ data: { items, total: items.length } });
    return Promise.resolve({ data: {} });
  });
  api.post.mockResolvedValue({ data: {} });
  api.patch.mockResolvedValue({ data: { success: true, auditoria: true } });
  api.delete.mockResolvedValue({ data: { success: true, mudou: true } });
}

/** A ULTIMA consulta a fila -- a primeira e a do carregamento inicial, sem filtro. */
function urlDaFila() {
  const chamadas = api.get.mock.calls.map(([u]) => u).filter((u) => u.startsWith('/admin/wpp/tickets?'));
  return new URLSearchParams(chamadas[chamadas.length - 1].split('?')[1]);
}

async function abrirDetalhe() {
  await userEvent.click(await screen.findByRole('button', { name: '#7' }));
  return screen.findByText(/Chamado #7/);
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Fila
// ---------------------------------------------------------------------------

describe('fila', () => {
  it('lista os não fechados por padrão, sem o operador precisar escolher', async () => {
    montarApi();
    render(<SupportTickets />);
    await screen.findByText('o jogo nao abre no pc');
    expect(urlDaFila().get('status')).toBe('abertos');
    expect(urlDaFila().get('parados')).toBeNull();
  });

  it('ordena do mais recente ao mais antigo por padrão', async () => {
    montarApi();
    render(<SupportTickets />);
    await screen.findByText('o jogo nao abre no pc');
    const p = urlDaFila();
    expect(p.get('sort_column')).toBe('aberto_em');
    expect(p.get('sort_direction')).toBe('desc');
  });

  it('clicar no cabeçalho de coluna altera a ordenação e envia para a API', async () => {
    montarApi();
    render(<SupportTickets />);
    await screen.findByText('o jogo nao abre no pc');

    const thChamado = screen.getByRole('columnheader', { name: /chamado/i });
    await userEvent.click(thChamado);

    await waitFor(() => {
      const p = urlDaFila();
      expect(p.get('sort_column')).toBe('id');
      expect(p.get('sort_direction')).toBe('asc');
    });

    await userEvent.click(thChamado);
    await waitFor(() => {
      const p = urlDaFila();
      expect(p.get('sort_column')).toBe('id');
      expect(p.get('sort_direction')).toBe('desc');
    });
  });

  it('o filtro por telefone e email é enviado para a API', async () => {
    montarApi();
    render(<SupportTickets />);
    await screen.findByText('o jogo nao abre no pc');

    await userEvent.type(screen.getByLabelText('Telefone'), '11988887777');
    await userEvent.type(screen.getByLabelText('E-mail'), 'cliente@x.com');
    await userEvent.click(screen.getByRole('button', { name: /buscar/i }));

    await waitFor(() => {
      const p = urlDaFila();
      expect(p.get('telefone')).toBe('11988887777');
      expect(p.get('email')).toBe('cliente@x.com');
    });
  });

  it('mostra com quem a conversa está agora', async () => {
    montarApi({ items: [chamado(), chamado({ id: 8, lid: 'b@lid', msg_abertura: 'outra coisa', agente_atual: null })] });
    render(<SupportTickets />);
    expect(await screen.findByText('HUMAN_PENDING')).toBeInTheDocument();
    expect(screen.getByText('Roteamento automático')).toBeInTheDocument();
  });

  it('o horário é lido como UTC e mostrado no fuso local', async () => {
    montarApi();
    render(<SupportTickets />);
    // 12:45 UTC em Brasília são 09:45 — a conversão vale no fuso de quem roda o teste.
    expect(await screen.findByText(formatUtcDateTime('2026-09-17 12:45:00'))).toBeInTheDocument();
    expect(new Date('2026-09-17T12:45:00Z').toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    })).toBe(formatUtcDateTime('2026-09-17 12:45:00'));
  });

  it('os distintivos de parado e esperando saem do campo', async () => {
    montarApi({ items: [chamado({ parado: true, cliente_esperando: false })] });
    render(<SupportTickets />);
    expect(await screen.findByText('Parado')).toBeInTheDocument();
    expect(screen.queryByText('Esperando')).not.toBeInTheDocument();
  });

  it('o telefone aparece mascarado na fila', async () => {
    montarApi();
    render(<SupportTickets />);
    expect(await screen.findByText('(11) 98888-7777')).toBeInTheDocument();
    expect(screen.queryByText('5511988887777')).not.toBeInTheDocument();
  });

  it('o filtro de status, período e parados vai inteiro para a API', async () => {
    montarApi();
    render(<SupportTickets />);
    await screen.findByText('o jogo nao abre no pc');

    await userEvent.selectOptions(screen.getByLabelText('Status'), 'fechado');
    await userEvent.type(screen.getByLabelText('De'), '2026-09-01');
    await userEvent.type(screen.getByLabelText('Até'), '2026-09-17');
    await userEvent.click(screen.getByLabelText('Só os parados'));
    await userEvent.click(screen.getByRole('button', { name: /buscar/i }));

    await waitFor(() => {
      const p = urlDaFila();
      expect(p.get('status')).toBe('fechado');
    });
    const p = urlDaFila();
    expect([p.get('de'), p.get('ate'), p.get('parados')]).toEqual(['2026-09-01', '2026-09-17', '1']);
  });

  it('"Fechar selecionados" manda os ids escolhidos e só depois de confirmar', async () => {
    montarApi({ items: [chamado(), chamado({ id: 8, lid: 'b@lid', msg_abertura: 'quero o reembolso' })] });
    render(<SupportTickets />);
    await screen.findByText('quero o reembolso');

    await userEvent.click(screen.getByLabelText('Selecionar chamado 8'));
    await userEvent.click(screen.getByRole('button', { name: /fechar selecionados \(1\)/i }));
    expect(api.post).not.toHaveBeenCalled();          // o modal ainda está aberto

    await userEvent.click(screen.getByRole('button', { name: /^fechar$/i }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/tickets/close-batch', { ids: [8] }));
  });

  it('o interruptor do resumo grava o que a tela mostra', async () => {
    montarApi();
    api.post.mockResolvedValue({ data: { enabled: true, daily_cap: 25 } });
    render(<SupportTickets />);

    await userEvent.click(await screen.findByLabelText('Resumo automático'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/admin/wpp/tickets/summary-config', { enabled: true, daily_cap: 25 },
    ));
  });

  // Bug 2026-09-22: o portao do detalhe vive na PRIMEIRA coluna, que e onde a rolagem
  // lateral comeca. Antes ele era um botao "Abrir" na ULTIMA, e abaixo de ~1775px de
  // viewport a tabela estourava o container e essa coluna saia inteira da tela -- com a
  // barra de rolagem horizontal 1300px abaixo da dobra, o dono leu como "tiraram o botao".
  it('o numero do chamado e a primeira coluna, e abre o detalhe', async () => {
    montarApi();
    render(<SupportTickets />);

    const linha = (await screen.findByText('o jogo nao abre no pc')).closest('tr');
    const primeiraComRotulo = within(linha).getAllByRole('cell')[1];
    expect(within(primeiraComRotulo).getByRole('button', { name: '#7' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '#7' }));
    expect(await screen.findByText(/Chamado #7/)).toBeInTheDocument();
  });

  it('nao existe mais botao "Abrir" no fim da linha', async () => {
    montarApi();
    render(<SupportTickets />);
    await screen.findByText('o jogo nao abre no pc');
    expect(screen.queryByRole('button', { name: /^abrir$/i })).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Tela estreita (celular) — bug 2026-09-22. A tabela de 9 colunas tem 1100px de rolagem
// lateral num aparelho de 390px: para ler UMA linha o dono arrastaria a tela inteira.
// Abaixo de 1024px a fila vira um cartao por chamado, tirado das MESMAS colunas.
// ---------------------------------------------------------------------------

describe('tela estreita (celular)', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: true, media: query, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }));
  });

  afterEach(() => {
    delete window.matchMedia;
  });

  it('a fila vira cartao: sem tabela, e o rotulo da coluna vira titulo do campo', async () => {
    montarApi();
    render(<SupportTickets />);
    await screen.findByText('o jogo nao abre no pc');

    // uma superficie so: a tabela nao fica escondida no DOM, ela nao existe
    expect(document.querySelector('table')).toBeNull();
    expect(screen.getByText('Aberto em')).toBeInTheDocument();
    expect(screen.getByText('O que o cliente disse')).toBeInTheDocument();
  });

  it('o numero do chamado fica no topo do cartao, e abre o detalhe', async () => {
    montarApi();
    render(<SupportTickets />);
    await screen.findByText('o jogo nao abre no pc');

    await userEvent.click(screen.getByRole('button', { name: '#7' }));
    expect(await screen.findByText(/Chamado #7/)).toBeInTheDocument();
  });

  it('o seletor de cada chamado sobrevive, entao o fechamento em lote funciona no celular', async () => {
    montarApi();
    render(<SupportTickets />);
    await screen.findByText('o jogo nao abre no pc');

    await userEvent.click(screen.getByLabelText('Selecionar chamado 7'));
    await userEvent.click(screen.getByRole('button', { name: /fechar selecionados/i }));
    await userEvent.click(await screen.findByRole('button', { name: /^fechar$/i }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/admin/wpp/tickets/close-batch', { ids: [7] },
    ));
  });
});

// ---------------------------------------------------------------------------
// Coluna de reembolso (EARS-23) — substitui o badge único; 4 estados, o mais
// avançado prevalece.
// ---------------------------------------------------------------------------

describe('coluna de reembolso (EARS-23)', () => {
  it('vazio quando nao ha reembolso nenhum', async () => {
    montarApi({ items: [chamado()] });
    render(<SupportTickets />);
    await screen.findByText('o jogo nao abre no pc');
    expect(screen.queryByText('Reembolso solicitado')).not.toBeInTheDocument();
    expect(screen.queryByText('Reembolso feito')).not.toBeInTheDocument();
    expect(screen.queryByText('Reembolso contestado')).not.toBeInTheDocument();
  });

  it('"Reembolso solicitado" quando so a interceptacao na conversa ligou', async () => {
    montarApi({ items: [chamado({ reembolso: 1 })] });
    render(<SupportTickets />);
    expect(await screen.findByText('Reembolso solicitado')).toBeInTheDocument();
  });

  it('"Reembolso feito" prevalece sobre "solicitado" quando os dois sao verdade', async () => {
    montarApi({ items: [chamado({ reembolso: 1, reembolso_confirmado: 'refunded' })] });
    render(<SupportTickets />);
    expect(await screen.findByText('Reembolso feito')).toBeInTheDocument();
    expect(screen.queryByText('Reembolso solicitado')).not.toBeInTheDocument();
  });

  it('"Reembolso contestado" para chargeback confirmado', async () => {
    montarApi({ items: [chamado({ reembolso: 1, reembolso_confirmado: 'charged_back' })] });
    render(<SupportTickets />);
    expect(await screen.findByText('Reembolso contestado')).toBeInTheDocument();
  });

  it('o detalhe mostra o mesmo estado que a fila', async () => {
    montarApi({ items: [chamado({ reembolso_confirmado: 'refunded' })] });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getAllByText('Reembolso feito').length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Detalhe: cada texto do design §2.6 a partir do campo
// ---------------------------------------------------------------------------

describe('detalhe — compras (EARS-4)', () => {
  it('compra localizada mostra o pacote e por onde se procurou', async () => {
    montarApi();
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getAllByText('Multijogos Xbox 360').length).toBeGreaterThan(0);
    expect(screen.getByText('tel:5511988887777; emails:cliente@x.com')).toBeInTheDocument();
  });

  it('nenhuma compra diz isso, e continua dizendo por onde procurou', async () => {
    montarApi({ items: [chamado({ compras_status: 'nenhuma', pacote_json: null })] });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getAllByText('Nenhuma compra localizada').length).toBeGreaterThan(0);
    expect(screen.getByText('tel:5511988887777; emails:cliente@x.com')).toBeInTheDocument();
  });

  it.each([['erro'], [null], [undefined]])(
    'consulta que falhou (%s) NUNCA vira "nenhuma compra"', async (status) => {
      montarApi({ items: [chamado({ compras_status: status, pacote_json: null })] });
      render(<SupportTickets />);
      await abrirDetalhe();
      expect(screen.getAllByText('Não foi possível consultar as compras').length).toBeGreaterThan(0);
      expect(screen.queryByText('Nenhuma compra localizada')).not.toBeInTheDocument();
    });

  it.each([
    [1, 'Acesso entregue'],
    [0, 'Acesso não entregue'],
    [null, 'Não foi possível saber'],
  ])('acesso_entregue=%s mostra "%s"', async (valor, texto) => {
    montarApi({ items: [chamado({ acesso_entregue: valor })] });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getByText(texto)).toBeInTheDocument();
  });
});

describe('detalhe — identificação (EARS-13) e não tocar', () => {
  it('o telefone aparece mascarado no detalhe, sem mudar o link do wa.me', async () => {
    montarApi();
    render(<SupportTickets />);
    await abrirDetalhe();
    // A fila (atrás do modal) e o detalhe mostram o MESMO telefone mascarado — os dois
    // links devem existir e nenhum perdeu o href do wa.me por causa da máscara.
    const links = screen.getAllByRole('link', { name: /98888-7777/i });
    expect(links.length).toBeGreaterThanOrEqual(1);
    links.forEach((link) => {
      expect(link).toHaveTextContent('(11) 98888-7777');
      expect(link).toHaveAttribute('href', 'https://wa.me/5511988887777');
    });
  });

  it('sem telefone e sem e-mail, diz que não localizou — nunca campo em branco', async () => {
    montarApi({ items: [chamado({ telefone: null, email: null, wa_link: null })] });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getAllByText('WhatsApp não localizado').length).toBeGreaterThan(0);
    expect(screen.getAllByText('E-mail não localizado').length).toBeGreaterThan(0);
  });

  it.each([
    [true, 'Ligado'],
    [false, 'Desligado'],
    [null, 'Não foi possível saber'],
  ])('não tocar = %s mostra "%s"', async (valor, texto) => {
    montarApi({ items: [chamado({ nao_tocar: valor, acesso_entregue: 1 })] });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getByText(texto)).toBeInTheDocument();
  });
});

describe('detalhe — resumo (EARS-6, 8, 9, 11)', () => {
  it('resumo pronto mostra problema e onde', async () => {
    montarApi({ items: [chamado({ resumo_status: 'ok', resumo_problema: 'controle sem fio nao conecta', resumo_onde: 'Xbox 360' })] });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getByText('controle sem fio nao conecta')).toBeInTheDocument();
    expect(screen.getByText('Xbox 360')).toBeInTheDocument();
  });

  it.each([
    ['pendente', 'Resumo em alguns minutos'],
    ['desligado', 'Resumo indisponível (desligado)'],
    ['teto', 'Resumo indisponível (teto diário)'],
    ['erro', 'Resumo indisponível (falha, nova tentativa em breve)'],
    ['desistiu', 'Resumo indisponível (falhou 3 vezes)'],
  ])('resumo_status=%s mostra "%s"', async (status, texto) => {
    montarApi({ items: [chamado({ resumo_status: status })] });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getByText(texto)).toBeInTheDocument();
  });
});

describe('detalhe — reembolso (EARS-7)', () => {
  it('o motivo do resumo, quando existe, é o que aparece', async () => {
    montarApi({ items: [chamado({ reembolso: 1, reembolso_motivo: 'KNOWN', resumo_status: 'ok', resumo_motivo_reembolso: 'comprou achando que era para PS3' })] });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getByText('comprou achando que era para PS3')).toBeInTheDocument();
  });

  it.each([
    ['KNOWN', 'motivo na conversa, resumo pendente'],
    ['UNKNOWN', 'não declarado'],
    ['UNDECIDED', 'motivo não verificado'],
    [null, 'motivo não verificado'],
  ])('sem texto do resumo, o veredito %s vira "%s"', async (veredito, texto) => {
    montarApi({ items: [chamado({ reembolso: 1, reembolso_motivo: veredito })] });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getByText(texto)).toBeInTheDocument();
  });

  it('"não verificado" nunca é mostrado como "não declarado"', async () => {
    montarApi({ items: [chamado({ reembolso: 1, reembolso_motivo: 'UNDECIDED' })] });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.queryByText('não declarado')).not.toBeInTheDocument();
  });

  it('chamado sem reembolso não mostra linha de motivo', async () => {
    montarApi({ items: [chamado({ reembolso: 0, reembolso_motivo: 'UNKNOWN' })] });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.queryByText('Motivo do reembolso')).not.toBeInTheDocument();
  });
});

describe('detalhe — consultas ao dono (EARS-21) e histórico', () => {
  it('consulta pendente do mesmo cliente aparece no chamado', async () => {
    montarApi({ detalhe: chamado({ consultas: [{ id: 5, question: 'tem para PS3?' }] }) });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getByText('tem para PS3?')).toBeInTheDocument();
  });

  it('consulta que não pôde ser lida não vira "nenhuma consulta"', async () => {
    montarApi({ detalhe: chamado({ consultas: null, consultas_erro: true }) });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getByText('Não foi possível consultar as pendências.')).toBeInTheDocument();
  });

  it('o histórico mostra quem fez cada mudança', async () => {
    montarApi({ eventos: [
      { id: 1, tipo: 'aberto', de: 'XBOX360_AGENT', para: 'HUMAN_PENDING', autor: 'sistema', criado_em: '2026-09-17 12:45:00' },
      { id: 2, tipo: 'status', de: 'aberto', para: 'fechado', autor: 'luis@x.com', criado_em: '2026-09-17 13:00:00' },
    ] });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getByText('por luis@x.com')).toBeInTheDocument();
    expect(screen.getByText('por sistema')).toBeInTheDocument();
  });
});

describe('detalhe — status (EARS-14) e atualizar dados', () => {
  it('fechar manda o status e recarrega a fila', async () => {
    montarApi();
    render(<SupportTickets />);
    await abrirDetalhe();
    await userEvent.click(screen.getByRole('button', { name: /fechar chamado/i }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/tickets/7/status', { status: 'fechado' }));
  });

  it('chamado fechado oferece reabrir, e o 409 explica qual chamado impede', async () => {
    montarApi({ items: [chamado({ status: 'fechado' })] });
    api.post.mockRejectedValue({ response: { status: 409, data: { erro: 'conflito', aberto_id: 12 } } });
    render(<SupportTickets />);
    await abrirDetalhe();

    await userEvent.click(screen.getByRole('button', { name: /reabrir/i }));
    expect(await screen.findByText(/chamado #12 aberto/i)).toBeInTheDocument();
  });

  it('"Atualizar dados" que falha avisa e mantém o que está na tela', async () => {
    montarApi();
    api.post.mockRejectedValue({ response: { status: 503, data: { erro: 'x' } } });
    render(<SupportTickets />);
    await abrirDetalhe();

    await userEvent.click(screen.getByRole('button', { name: /atualizar dados/i }));
    expect(await screen.findByText(/continua valendo/i)).toBeInTheDocument();
    expect(screen.getAllByText('Multijogos Xbox 360').length).toBeGreaterThan(0);
  });

  it('o retrato mostrado é o do enriquecimento, com a data dele', async () => {
    montarApi();
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getByText(`retrato de ${formatUtcDateTime('2026-09-17 12:50:00')}`)).toBeInTheDocument();
  });
});


// ---------------------------------------------------------------------------
// T7 — acoes sobre a sessao a partir do chamado (EARS-15, EARS-16, EARS-16a)
// ---------------------------------------------------------------------------

describe('acoes de sessao pelo chamado', () => {
  it('"Ver conversa" abre o historico da MESMA sessao, sem procurar pelo identificador', async () => {
    montarApi();
    api.get.mockImplementation((url) => {
      if (url.startsWith('/admin/items')) return Promise.resolve({ data: { items: [] } });
      if (url.startsWith('/admin/wpp/tickets/summary-config')) return Promise.resolve({ data: { enabled: false, daily_cap: 25 } });
      if (url.startsWith('/admin/wpp/agents')) return Promise.resolve({ data: { agents: [] } });
      if (/\/admin\/wpp\/tickets\/\d+\/events/.test(url)) return Promise.resolve({ data: { items: [] } });
      if (/\/admin\/wpp\/tickets\/\d+$/.test(url)) return Promise.resolve({ data: chamado() });
      if (url.startsWith('/admin/wpp/tickets?')) return Promise.resolve({ data: { items: [chamado()], total: 1 } });
      if (url.includes('/messages')) return Promise.resolve({ data: { items: [], total: 0 } });
      return Promise.resolve({ data: {} });
    });
    render(<SupportTickets />);
    await abrirDetalhe();

    await userEvent.click(screen.getByRole('button', { name: /ver conversa/i }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(
      expect.stringContaining(`/admin/wpp/sessions/${encodeURIComponent('111@lid')}/messages`),
    ));
  });

  it('"Trocar agente" usa a rota de sessao e leva o chamado de origem', async () => {
    montarApi();
    render(<SupportTickets />);
    await abrirDetalhe();

    await userEvent.click(screen.getByRole('button', { name: /trocar agente/i }));
    await userEvent.click(await screen.findByRole('button', { name: /salvar/i }));

    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
      `/admin/wpp/sessions/${encodeURIComponent('111@lid')}/agent`,
      expect.objectContaining({ ticket_id: 7 }),
    ));
  });

  it('"Nao tocar" manda lid + ticket_id na mesma rota da tela de sessoes', async () => {
    montarApi();
    render(<SupportTickets />);
    await abrirDetalhe();

    await userEvent.click(screen.getByRole('button', { name: /nao tocar/i }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
      `/admin/wpp/sessions/${encodeURIComponent('111@lid')}/dont-touch`,
      { active: true, ticket_id: 7 },
    ));
  });

  it('acao que valeu mas nao foi auditada avisa em vez de calar', async () => {
    montarApi();
    api.patch.mockResolvedValue({ data: { success: true, auditoria: false } });
    render(<SupportTickets />);
    await abrirDetalhe();

    await userEvent.click(screen.getByRole('button', { name: /nao tocar/i }));
    expect(await screen.findByText(/nao entrou no historico deste chamado/i)).toBeInTheDocument();
  });

  it('o chamado FECHADO continua oferecendo as acoes, e elas auditam nele', async () => {
    montarApi({ items: [chamado({ status: 'fechado' })] });
    render(<SupportTickets />);
    await abrirDetalhe();

    await userEvent.click(screen.getByRole('button', { name: /nao tocar/i }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
      expect.stringContaining('/dont-touch'),
      { active: true, ticket_id: 7 },
    ));
  });
});

// ---------------------------------------------------------------------------
// Custo de IA (T8 do teto por comprador -- EARS-30, 31, 34)
// docs/modules/chatbot-whatsapp/changes/2026-10-16-teto-de-custo-llm-por-comprador/
// ---------------------------------------------------------------------------

describe('custo de IA', () => {
  it('coluna_custo', async () => {
    montarApi({
      items: [
        chamado({ llm_cost: { total: 1.23, pos_venda: 0.8, teto: 4, teto_atingido: false } }),
        chamado({ id: 8, msg_abertura: 'sem custo', llm_cost: null }),
      ],
    });
    render(<SupportTickets />);
    const linha = (await screen.findByText('o jogo nao abre no pc')).closest('tr');
    expect(within(linha).getByText('US$ 1,23')).toBeInTheDocument();
    expect(within(linha).getByText('pós-venda US$ 0,80 de 4,00')).toBeInTheDocument();

    // O custo que falhou nao derruba a linha: o resto dela continua na tela.
    const semCusto = screen.getByText('sem custo').closest('tr');
    expect(within(semCusto).getByTitle('custo indisponível')).toHaveTextContent('—');
    expect(within(semCusto).getByRole('button', { name: '#8' })).toBeInTheDocument();
  });

  it('detalhe_mostra_custo', async () => {
    // O detalhe le o PROPRIO custo (aliases completos), nao o da linha da fila.
    montarApi({
      items: [chamado({ llm_cost: { total: 1.23, pos_venda: 0.8, teto: 4, teto_atingido: false } })],
      detalhe: chamado({ llm_cost: { total: 9.99, pos_venda: 4.5, teto: 4, teto_atingido: true } }),
    });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(screen.getByText('US$ 9,99')).toBeInTheDocument();
    expect(screen.getByText('pós-venda US$ 4,50 de 4,00')).toBeInTheDocument();
    expect(screen.getByText('teto atingido')).toBeInTheDocument();
  });
});

describe('modelos que responderam (T9 de 2026-11-13-provedor-de-llm-plugavel)', () => {
  it('mostra_modelos_do_chamado', async () => {
    const modelos = [
      { model: 'deepseek-v4-pro', respostas: 5 },
      { model: 'openrouter:deepseek/deepseek-v4-pro', respostas: 1 },
    ];
    montarApi({ items: [chamado({ llm_models: modelos })] });
    render(<SupportTickets />);

    // Na fila, a coluna "Modelos IA".
    const linha = (await screen.findByRole('button', { name: '#7' })).closest('tr');
    expect(within(linha).getByText('openrouter:deepseek/deepseek-v4-pro')).toBeInTheDocument();
    expect(within(linha).getByText('× 5')).toBeInTheDocument();

    // No detalhe, "Atendido por".
    await abrirDetalhe();
    const rotulo = screen.getByText('Atendido por');
    const valor = rotulo.parentElement;
    expect(within(valor).getByText('deepseek-v4-pro')).toBeInTheDocument();
    expect(within(valor).getByText('× 1')).toBeInTheDocument();
  });

  it('modelos indisponiveis no chamado dizem isso e o detalhe abre', async () => {
    montarApi({ items: [chamado({ llm_models: null })] });
    render(<SupportTickets />);
    await abrirDetalhe();
    const valor = screen.getByText('Atendido por').parentElement;
    expect(within(valor).getByTitle('modelos indisponíveis')).toBeInTheDocument();
    expect(screen.getAllByText('Agora com').length).toBeGreaterThan(1); // coluna + linha do detalhe
  });
});

describe('retomada manual do agente no chamado (T2 de 2026-11-15-retomada-manual-do-agente-na-sessao)', () => {
  it('botao_retomar_ia_no_chamado_dispara_retomada_e_atualiza_detalhe', async () => {
    montarApi({ items: [chamado({ id: 7, agente_atual: 'MULTIGAMES_AGENT', nao_tocar: false })] });
    api.post.mockResolvedValueOnce({
      data: { success: true, current_agent: 'MULTIGAMES_AGENT', blocks_sent: 1, auditoria: true },
    });

    render(<SupportTickets />);
    await abrirDetalhe();

    const botao = screen.getByRole('button', { name: /retomar ia/i });
    expect(botao).not.toBeDisabled();
    await userEvent.click(botao);

    expect(api.post).toHaveBeenCalledWith(
      '/admin/wpp/sessions/111%40lid/resume',
      { ticket_id: 7 },
    );
    expect(await screen.findByText(/IA retomou a conversa/i)).toBeInTheDocument();
  });

  it('botao_retomar_ia_fica_desabilitado_no_chamado_com_nao_tocar_ativo', async () => {
    montarApi({ items: [chamado({ id: 7, agente_atual: 'MULTIGAMES_AGENT', nao_tocar: true })] });
    render(<SupportTickets />);
    await abrirDetalhe();

    const botao = screen.getByRole('button', { name: /retomar ia/i });
    expect(botao).toBeDisabled();
    expect(botao).toHaveAttribute('title', expect.stringMatching(/Não tocar/i));
  });

  it('botao_retomar_ia_no_chamado_exige_trocar_agente_antes_quando_humano', async () => {
    montarApi({ items: [chamado({ id: 7, agente_atual: 'HUMAN_PENDING', nao_tocar: false })] });
    render(<SupportTickets />);
    await abrirDetalhe();

    const botao = screen.getByRole('button', { name: /retomar ia/i });
    expect(botao).toBeDisabled();
    expect(botao).toHaveAttribute('title', expect.stringMatching(/Troque o combo/i));
  });

  it('retomar_ia_no_chamado_mostra_carregamento_e_exibe_aviso_se_falhar', async () => {
    montarApi({ items: [chamado({ id: 7, agente_atual: 'MULTIGAMES_AGENT', nao_tocar: false })] });
    let rejectReq;
    api.post.mockImplementationOnce(() => new Promise((_, rej) => { rejectReq = rej; }));

    render(<SupportTickets />);
    await abrirDetalhe();

    const botao = screen.getByRole('button', { name: /retomar ia/i });
    await userEvent.click(botao);

    expect(screen.getByRole('button', { name: /retomando/i })).toBeDisabled();
    rejectReq({ response: { data: { error: 'Erro ao gerar resposta' } } });
    expect(await screen.findByText('Erro ao gerar resposta')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retomar ia/i })).not.toBeDisabled();
  });
});

// ---------------------------------------------------------------------------
// T6 de 2026-12-07-problema-conhecido-e-historico-do-chamado: memoria do chamado no detalhe
// (linha do tempo, problemas, pendencia, anteriores, telemetria, acoes) e colunas da fila.
// ---------------------------------------------------------------------------

function memoriaCheia(extra = {}) {
  return {
    chamado: { id: 7, status: 'aberto', aberto_em: 'Mon, 07 Dec 2026 12:00:00 GMT', lid: '111@lid' },
    pendencia: null,
    notas: [],
    problemas: [],
    anteriores: [],
    anteriores_truncado: false,
    telemetria: { status: 'sem_erros', conta: '2703', desde: 'Mon, 30 Nov 2026 12:00:00 GMT', horas: 192, itens: [] },
    ...extra,
  };
}

function secao(titulo) {
  return screen.getByRole('heading', { name: titulo }).closest('section');
}

describe('memória do chamado — detalhe', () => {
  it('linha_do_tempo_junta_notas_e_eventos', async () => {
    montarApi({
      eventos: [
        { id: 1, tipo: 'aberto', de: 'XBOX360_AGENT', para: 'HUMAN_PENDING', autor: 'sistema', criado_em: '2026-12-01 10:00:00' },
        { id: 2, tipo: 'problema_ligado', de: null, para: '12', motivo: 'Tela preta no Xenia', autor: 'luis@x.com', criado_em: 'Tue, 01 Dec 2026 12:00:00 GMT' },
      ],
      memoria: memoriaCheia({
        notas: [{ id: 30, ticket_id: 7, tipo: 'nota', texto: 'liguei para o cliente', ref: null, autor: 'ana@x.com', criado_em: 'Tue, 01 Dec 2026 11:00:00 GMT' }],
      }),
    });
    render(<SupportTickets />);
    await abrirDetalhe();
    await screen.findByText('liguei para o cliente');

    const itens = within(secao('Linha do tempo')).getAllByRole('listitem').map((li) => li.textContent);
    // Do mais novo ao mais antigo, misturando as duas fontes; cada uma com o autor.
    expect(itens[0]).toMatch(/problema_ligado.*Tela preta no Xenia.*por luis@x\.com/);
    expect(itens[1]).toMatch(/nota.*por ana@x\.com.*liguei para o cliente/);
    expect(itens[2]).toMatch(/aberto.*por sistema/);
    expect(itens).toHaveLength(3);
  });

  it('detalhe_mostra_problemas_e_pendencia', async () => {
    montarApi({
      memoria: memoriaCheia({
        pendencia: { id: 31, texto: 'esperar o print do cliente', autor: 'ana@x.com', criado_em: 'Tue, 01 Dec 2026 11:00:00 GMT' },
        problemas: [{
          id: 12, titulo: 'Tela preta no Xenia', classe: 'bug', estado: 'aberto', prioridade: 'P1',
          orientacao: { texto: 'pedir a versão do app', autor: 'luis@x.com', criado_em: 'Tue, 01 Dec 2026 09:00:00 GMT' },
          bugs: [{ projeto: 'retrobatnew', bug_ref: 'docs/bugs/2026-12-01-tela-preta.md' }],
        }],
      }),
    });
    render(<SupportTickets />);
    await abrirDetalhe();

    const problemas = secao('Problemas');
    expect(await within(problemas).findByText('Tela preta no Xenia')).toBeInTheDocument();
    expect(within(problemas).getByText('#12')).toBeInTheDocument();
    expect(within(problemas).getByText('aberto')).toBeInTheDocument();
    expect(within(problemas).getByText('prioridade P1')).toBeInTheDocument();
    expect(within(problemas).getByText(/Orientação: pedir a versão do app/)).toBeInTheDocument();
    expect(within(problemas).getByText('retrobatnew:docs/bugs/2026-12-01-tela-preta.md')).toBeInTheDocument();

    const pendencia = secao('Pendência');
    expect(within(pendencia).getByText('esperar o print do cliente')).toBeInTheDocument();
    expect(within(pendencia).getByText(/por ana@x\.com/)).toBeInTheDocument();
  });

  it('detalhe_mostra_chamados_anteriores', async () => {
    montarApi({
      memoria: memoriaCheia({
        anteriores: [{
          id: 401, status: 'fechado', aberto_em: 'Sun, 01 Nov 2026 10:00:00 GMT', pendencia: null,
          notas: [{ id: 5, ticket_id: 401, tipo: 'triagem', texto: 'Veredito: bug do Xenia', ref: 'retrobatnew:docs/triagem/registros/x.md', autor: 'skill:triagem-chamados', criado_em: 'Sun, 01 Nov 2026 12:00:00 GMT' }],
          problemas: [{ id: 12, titulo: 'Tela preta', classe: 'bug', estado: 'aberto', prioridade: 'P2', orientacao: null, bugs: [] }],
        }],
        anteriores_truncado: true,
      }),
    });
    render(<SupportTickets />);
    await abrirDetalhe();

    const anteriores = secao('Chamados anteriores');
    expect(await within(anteriores).findByText('Chamado #401')).toBeInTheDocument();
    expect(within(anteriores).getByText('Veredito: bug do Xenia')).toBeInTheDocument();
    expect(within(anteriores).getByText('#12 Tela preta (aberto)')).toBeInTheDocument();
    expect(within(anteriores).getByText(/há outros mais antigos/)).toBeInTheDocument();
  });

  it('estados_vazios_dizem_o_que_falta', async () => {
    montarApi({ memoria: memoriaCheia({ telemetria: { status: 'sem_conta', motivo: 'sem conta' } }) });
    render(<SupportTickets />);
    await abrirDetalhe();

    expect(await within(secao('Pendência')).findByText('sem pendência')).toBeInTheDocument();
    expect(within(secao('Problemas')).getByText('nenhum problema ligado')).toBeInTheDocument();
    expect(within(secao('Linha do tempo')).getByText('nenhuma nota')).toBeInTheDocument();
    expect(within(secao('Chamados anteriores')).getByText('nenhum chamado anterior deste cliente')).toBeInTheDocument();
    expect(within(secao('Telemetria da conta')).getByText('telemetria indisponível para este cliente (sem conta)')).toBeInTheDocument();
  });

  it('conta não identificada diz o motivo', async () => {
    montarApi({ memoria: memoriaCheia({ telemetria: { status: 'nao_identificada', motivo: 'não identificada' } }) });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(await screen.findByText('telemetria indisponível para este cliente (não identificada)')).toBeInTheDocument();
  });

  it('detalhe_mostra_erros_da_conta', async () => {
    montarApi({
      memoria: memoriaCheia({
        telemetria: {
          status: 'erros', conta: '2703', desde: 'Mon, 30 Nov 2026 12:00:00 GMT', horas: 192,
          itens: [
            { id: 88124, time: '2026-12-06 15:00:00', project: 'retrobatnew', versao: '11/11/2026', mensagem: 'Falha no download do jogo' },
            { id: 88123, time: '2026-12-05 14:00:00', project: 'retrobatnew', versao: null, mensagem: 'Xenia fechou' },
          ],
        },
      }),
    });
    render(<SupportTickets />);
    await abrirDetalhe();

    const tel = secao('Telemetria da conta');
    expect(await within(tel).findByText('Falha no download do jogo')).toBeInTheDocument();
    expect(within(tel).getByText('versão 11/11/2026')).toBeInTheDocument();
    expect(within(tel).getByText('versão desconhecida')).toBeInTheDocument();
    expect(within(tel).getAllByText('retrobatnew')).toHaveLength(2);
    expect(within(tel).getByText(formatUtcDateTime('2026-12-06 15:00:00'))).toBeInTheDocument();
    const link = within(tel).getByRole('link', { name: 'Abrir o erro 88124 na tela de erros' });
    expect(link).toHaveAttribute('href', '/erros?account=2703&start_date=2026-12-06&end_date=2026-12-06');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('o link de um erro das 01:30 UTC leva o dia UTC, não o dia de Brasília da tela', async () => {
    const tzAntes = process.env.TZ;
    process.env.TZ = 'America/Sao_Paulo';
    try {
      montarApi({
        memoria: memoriaCheia({
          telemetria: {
            status: 'erros', conta: '2703', desde: 'Mon, 30 Nov 2026 12:00:00 GMT', horas: 192,
            itens: [{ id: 9, time: '2026-12-05 01:30:00', project: 'retrobatnew', versao: null, mensagem: 'erro de madrugada' }],
          },
        }),
      });
      render(<SupportTickets />);
      await abrirDetalhe();
      const tel = secao('Telemetria da conta');
      await within(tel).findByText('erro de madrugada');
      // A tela mostra o dia de Brasilia (04/12, 22:30)...
      expect(within(tel).getByText(/04\/12\/2026.*22:30/)).toBeInTheDocument();
      // ...e o link leva o dia que o banco compara (05/12, UTC).
      expect(within(tel).getByRole('link', { name: 'Abrir o erro 9 na tela de erros' }))
        .toHaveAttribute('href', '/erros?account=2703&start_date=2026-12-05&end_date=2026-12-05');
    } finally {
      if (tzAntes === undefined) delete process.env.TZ; else process.env.TZ = tzAntes;
    }
  });

  it('conta_sem_erros_diz_nenhum_erro', async () => {
    montarApi({ memoria: memoriaCheia() });
    render(<SupportTickets />);
    await abrirDetalhe();
    const tel = secao('Telemetria da conta');
    expect(await within(tel).findByText('nenhum erro da conta neste período')).toBeInTheDocument();
    expect(within(tel).getByText(/conta 2703/)).toBeInTheDocument();
  });

  it('telemetria que falhou diz isso e o resto da memória aparece', async () => {
    montarApi({
      memoria: memoriaCheia({
        telemetria: { status: 'falhou' },
        problemas: [{ id: 12, titulo: 'Tela preta no Xenia', classe: 'bug', estado: 'aberto', prioridade: 'P2', orientacao: null, bugs: [] }],
      }),
    });
    render(<SupportTickets />);
    await abrirDetalhe();
    expect(await within(secao('Telemetria da conta')).findByText('falha ao ler a telemetria')).toBeInTheDocument();
    expect(within(secao('Problemas')).getByText('Tela preta no Xenia')).toBeInTheDocument();
  });

  it('/memoria com 500: a ficha e os eventos continuam na tela, e as seções dizem que falharam', async () => {
    montarApi({
      eventos: [{ id: 1, tipo: 'aberto', de: 'XBOX360_AGENT', para: 'HUMAN_PENDING', autor: 'sistema', criado_em: '2026-09-17 12:45:00' }],
      memoria: Object.assign(new Error('500'), { response: { status: 500, data: { erro: 'Erro ao ler a memoria do chamado.' } } }),
    });
    render(<SupportTickets />);
    await abrirDetalhe();

    expect((await screen.findAllByText('Falha ao ler a memória do chamado.')).length).toBe(4);
    expect(screen.getAllByText('o jogo nao abre no pc').length).toBeGreaterThan(0);
    expect(screen.getByText('por sistema')).toBeInTheDocument();
    expect(screen.queryByText('nenhum problema ligado')).not.toBeInTheDocument();
    expect(screen.queryByText('sem pendência')).not.toBeInTheDocument();
    expect(screen.queryByText('nenhuma nota')).not.toBeInTheDocument();
    expect(screen.getByText(/Notas: falha ao ler/)).toBeInTheDocument();
  });
});

describe('memória do chamado — ações', () => {
  it('gravar nota manda tipo e texto, limpa o campo e relê a memória', async () => {
    montarApi({ memoria: memoriaCheia() });
    api.post.mockResolvedValue({ data: { success: true, mudou: true, id: 40 } });
    render(<SupportTickets />);
    await abrirDetalhe();

    const campo = await screen.findByLabelText('Nova nota');
    await userEvent.type(campo, 'cliente pediu retorno amanhã');
    await userEvent.click(screen.getByRole('button', { name: 'Gravar nota' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/tickets/7/notes', { tipo: 'nota', texto: 'cliente pediu retorno amanhã' }));
    await waitFor(() => expect(campo).toHaveValue(''));
    const leituras = api.get.mock.calls.map(([u]) => u).filter((u) => u.endsWith('/memoria'));
    expect(leituras.length).toBe(2);
  });

  it('"Gravar como pendência" grava com o tipo pendencia', async () => {
    montarApi({ memoria: memoriaCheia() });
    api.post.mockResolvedValue({ data: { success: true, mudou: true, id: 41 } });
    render(<SupportTickets />);
    await abrirDetalhe();
    await userEvent.type(await screen.findByLabelText('Nova nota'), 'esperar o print');
    await userEvent.click(screen.getByRole('button', { name: 'Gravar como pendência' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/tickets/7/notes', { tipo: 'pendencia', texto: 'esperar o print' }));
  });

  it('falha_ao_gravar_mantem_o_texto', async () => {
    montarApi({ memoria: memoriaCheia() });
    api.post.mockRejectedValue({ response: { status: 500, data: { erro: 'Erro ao gravar. Nada foi alterado.' } } });
    render(<SupportTickets />);
    await abrirDetalhe();

    const campo = await screen.findByLabelText('Nova nota');
    await userEvent.type(campo, 'texto que não pode sumir');
    await userEvent.click(screen.getByRole('button', { name: 'Gravar nota' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Erro ao gravar. Nada foi alterado.');
    expect(campo).toHaveValue('texto que não pode sumir');
  });

  it('recusa 400 mostra o campo e o motivo, e mantém o texto', async () => {
    montarApi({ memoria: memoriaCheia() });
    api.post.mockRejectedValue({ response: { status: 400, data: { success: false, erro: 'invalido', campo: 'texto', motivo: 'acima de 4000 caracteres' } } });
    render(<SupportTickets />);
    await abrirDetalhe();
    const campo = await screen.findByLabelText('Nova nota');
    await userEvent.type(campo, 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Gravar nota' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Recusado: texto acima de 4000 caracteres.');
    expect(campo).toHaveValue('x');
  });

  it('concluir a pendência chama a rota própria', async () => {
    montarApi({ memoria: memoriaCheia({ pendencia: { id: 31, texto: 'esperar o print', autor: 'ana@x.com', criado_em: 'Tue, 01 Dec 2026 11:00:00 GMT' } }) });
    api.post.mockResolvedValue({ data: { success: true, mudou: true, id: 42 } });
    render(<SupportTickets />);
    await abrirDetalhe();
    await userEvent.click(await screen.findByRole('button', { name: 'Concluir pendência' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/tickets/7/pendencia/concluir'));
  });

  it('ligar manda o chamado ao problema e avisa o redirecionamento do duplicado', async () => {
    montarApi({ memoria: memoriaCheia() });
    api.post.mockResolvedValue({ data: { success: true, mudou: true, issue_id: 15, redirecionado_de: 12 } });
    render(<SupportTickets />);
    await abrirDetalhe();
    await userEvent.type(await screen.findByLabelText('Número do problema'), '#12');
    await userEvent.click(screen.getByRole('button', { name: 'Ligar ao problema' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/wpp/issues/12/tickets', { ticket_id: 7 }));
    expect(await screen.findByText(/ligado ao #15/)).toBeInTheDocument();
  });

  it('ligar a problema inexistente diz que não encontrou e mantém o número', async () => {
    montarApi({ memoria: memoriaCheia() });
    api.post.mockRejectedValue({ response: { status: 404, data: { success: false, erro: 'nao_encontrado' } } });
    render(<SupportTickets />);
    await abrirDetalhe();
    const campo = await screen.findByLabelText('Número do problema');
    await userEvent.type(campo, '999');
    await userEvent.click(screen.getByRole('button', { name: 'Ligar ao problema' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Não encontrado/);
    expect(campo).toHaveValue('999');
  });

  it('desligar usa o DELETE do vínculo', async () => {
    montarApi({ memoria: memoriaCheia({ problemas: [{ id: 12, titulo: 'Tela preta no Xenia', classe: 'bug', estado: 'aberto', prioridade: 'P2', orientacao: null, bugs: [] }] }) });
    render(<SupportTickets />);
    await abrirDetalhe();
    await userEvent.click(await screen.findByRole('button', { name: 'Desligar o problema #12' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/admin/wpp/issues/12/tickets/7'));
  });
});

describe('memória do chamado — fila', () => {
  it('fila_mostra_problema_pendencia_e_triagem', async () => {
    montarApi({ items: [
      chamado({ problemas: [{ id: 12, estado: 'aberto' }], pendencia: true, ultima_triagem: '2026-12-07 14:30:00', memoria_erro: false }),
      chamado({ id: 8, lid: 'b@lid', msg_abertura: 'outra coisa', problemas: [], pendencia: false, ultima_triagem: null, memoria_erro: false }),
      chamado({ id: 9, lid: 'c@lid', msg_abertura: 'terceira', memoria_erro: true }),
    ] });
    render(<SupportTickets />);
    await screen.findByText('o jogo nao abre no pc');

    expect(screen.getByRole('columnheader', { name: 'Problemas' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Pendência' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Última triagem' })).toBeInTheDocument();

    const linha7 = within(screen.getByRole('button', { name: '#7' }).closest('tr'));
    expect(linha7.getByText('#12 aberto')).toBeInTheDocument();
    expect(linha7.getByText('pendente')).toBeInTheDocument();
    expect(linha7.getByText(formatUtcDateTime('2026-12-07 14:30:00'))).toBeInTheDocument();

    const linha8 = within(screen.getByRole('button', { name: '#8' }).closest('tr'));
    expect(linha8.getByText('nenhum')).toBeInTheDocument();
    expect(linha8.getByText('sem pendência')).toBeInTheDocument();
    expect(linha8.getByText('não triado')).toBeInTheDocument();

    // A leitura que falhou nunca vira "não triado" nem "nenhum" (EARS-26/30).
    const linha9 = within(screen.getByRole('button', { name: '#9' }).closest('tr'));
    expect(linha9.getAllByText('falha ao ler')).toHaveLength(3);
    expect(linha9.queryByText('não triado')).not.toBeInTheDocument();
    expect(linha9.queryByText('nenhum')).not.toBeInTheDocument();
  });
});
