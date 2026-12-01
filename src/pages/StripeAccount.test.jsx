/**
 * T6 — sub-tela "Conta Stripe" por loja (modal aberto pela tela de lojas).
 *
 * O que estes testes protegem: o endereço e o único evento do webhook aparecem (EARS-6); com
 * conta cadastrada, modo, final 4, autor e data (EARS-7); sem conta, "sem conta Stripe
 * cadastrada" e a origem atual (EARS-8); os campos de senha nunca vêm preenchidos e são limpos
 * depois do envio; remover pede confirmação; o `error` da rota aparece na tela.
 *
 * Spec: docs/modules/pagamentos/changes/2026-11-30-conta-stripe-por-loja-no-admin/
 *
 * Rodar:  npx vitest run src/pages/StripeAccount.test.jsx
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import api from '@/services/api';
import StripeAccountModal from './StripeAccount';

const LOJA = { id: 600004, name: 'Loja do checkout2' };
const URL = '/admin/stores/600004/stripe_account';
const CHAVE = 'sk_live_51AAAAaaaaBBBBbbbbCCCCccccDDDDdddd9Z7Q';
const WEBHOOK = 'whsec_AAAAaaaaBBBBbbbbCCCCcccc1111';
const WEBHOOK_URL = 'https://digitalstoregames.pythonanywhere.com/stripe_webhook';

const vazia = (origem) => ({
  store_id: 600004, cadastrada: false, mode: null, secret_key_last4: null, updated_by: null,
  updated_at: null, origem, webhook_url: WEBHOOK_URL, webhook_evento: 'checkout.session.completed',
});
const CADASTRADA = {
  ...vazia('cadastro'), cadastrada: true, mode: 'live', secret_key_last4: '9Z7Q',
  updated_by: 'operador@x.com', updated_at: '2026-11-30 15:04:05',
};

function erroHttp(status, error) {
  const e = new Error(`HTTP ${status}`);
  e.response = { status, data: { error } };
  return e;
}

function abrir(conta) {
  api.get.mockResolvedValue({ data: conta });
  return render(<StripeAccountModal store={LOJA} onClose={() => {}} />);
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('StripeAccountModal', () => {
  it('mostra_endereco_e_evento_do_webhook', async () => {
    abrir(vazia('principal'));
    const webhook = await screen.findByTestId('webhook');
    expect(webhook).toHaveTextContent(WEBHOOK_URL);
    expect(webhook).toHaveTextContent('checkout.session.completed');
    expect(api.get).toHaveBeenCalledWith(URL);
  });

  it('mostra_modo_final_e_autor', async () => {
    abrir(CADASTRADA);
    const situacao = await screen.findByTestId('situacao');
    expect(situacao).toHaveTextContent(/conta stripe cadastrada/i);
    expect(situacao).toHaveTextContent(/live/);
    expect(situacao).toHaveTextContent('9Z7Q');
    expect(situacao).toHaveTextContent('operador@x.com');
    expect(situacao).toHaveTextContent(/30\/11\/2026/);
    expect(situacao).not.toHaveTextContent(/sem conta/i);
  });

  it('estado_vazio_mostra_origem_atual', async () => {
    for (const [origem, texto] of [['principal', /conta principal do servidor/],
      ['arquivo', /arquivo de chaves do servidor/], ['nenhuma', /nenhuma/]]) {
      const { unmount } = abrir(vazia(origem));
      const situacao = await screen.findByTestId('situacao');
      expect(situacao).toHaveTextContent(/sem conta stripe cadastrada/i);
      expect(situacao).toHaveTextContent(texto);
      expect(screen.queryByRole('button', { name: /remover conta/i })).toBeNull();
      unmount();
    }
  });

  it('campos de senha nunca pre-preenchidos e limpos depois de salvar; mostra a conta nova', async () => {
    abrir(vazia('principal'));
    const user = userEvent.setup();
    const chave = await screen.findByLabelText(/chave secreta/i);
    const segredo = screen.getByLabelText(/segredo do webhook/i);
    expect(chave).toHaveAttribute('type', 'password');
    expect(segredo).toHaveAttribute('type', 'password');
    expect(chave).toHaveValue('');
    expect(segredo).toHaveValue('');

    api.put.mockResolvedValue({ data: CADASTRADA });
    await user.type(chave, CHAVE);
    await user.type(segredo, WEBHOOK);
    await user.click(screen.getByRole('button', { name: /salvar/i }));

    expect(api.put).toHaveBeenCalledWith(URL, { secret_key: CHAVE, webhook_secret: WEBHOOK });
    expect(await screen.findByRole('status')).toHaveTextContent(/conta salva/i);
    expect(screen.getByTestId('situacao')).toHaveTextContent('9Z7Q');
    expect(chave).toHaveValue('');
    expect(segredo).toHaveValue('');
    expect(document.body.textContent).not.toContain(CHAVE.slice(0, 12));
  });

  it('erro da rota aparece e os campos sao limpos', async () => {
    abrir(vazia('principal'));
    const user = userEvent.setup();
    const msg = 'A Stripe recusou a chave: Invalid API Key provided: sk_live_****9Z7Q';
    api.put.mockRejectedValue(erroHttp(400, msg));
    await user.type(await screen.findByLabelText(/chave secreta/i), CHAVE);
    await user.type(screen.getByLabelText(/segredo do webhook/i), WEBHOOK);
    await user.click(screen.getByRole('button', { name: /salvar/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(msg);
    expect(screen.getByLabelText(/chave secreta/i)).toHaveValue('');
    expect(screen.getByTestId('situacao')).toHaveTextContent(/sem conta/i);
  });

  it('salvar com campo vazio nao chama a rota', async () => {
    abrir(vazia('principal'));
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/chave secreta/i), CHAVE);
    await user.click(screen.getByRole('button', { name: /salvar/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/preencha/i);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('remover pede confirmacao e volta ao estado vazio com a origem anterior', async () => {
    abrir(CADASTRADA);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /remover conta/i }));
    expect(api.delete).not.toHaveBeenCalled();

    // Cancelar não remove.
    await user.click(screen.getByRole('button', { name: /cancelar/i }));
    expect(api.delete).not.toHaveBeenCalled();

    api.delete.mockResolvedValue({ data: vazia('arquivo') });
    await user.click(screen.getByRole('button', { name: /remover conta/i }));
    await user.click(screen.getByRole('button', { name: /^remover$/i }));
    expect(api.delete).toHaveBeenCalledWith(URL);
    const situacao = await screen.findByText(/sem conta stripe cadastrada/i);
    expect(within(situacao.closest('section')).getByText(/arquivo de chaves do servidor/)).toBeInTheDocument();
  });

  it('falha ao carregar mostra o erro da rota', async () => {
    api.get.mockRejectedValue(erroHttp(404, 'loja 600004 não encontrada'));
    render(<StripeAccountModal store={LOJA} onClose={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('loja 600004 não encontrada');
    expect(screen.queryByLabelText(/chave secreta/i)).toBeNull();
  });
});
