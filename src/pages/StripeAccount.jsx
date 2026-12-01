/**
 * Conta Stripe da loja — sub-tela (modal) aberta pela tela de lojas.
 *
 * Rotas: GET/PUT/DELETE /admin/stores/<id>/stripe_account (backend `adminapi.py`). Nenhuma
 * resposta traz a chave nem o segredo: a tela mostra modo, final 4, autor e data (EARS-7), ou
 * "sem conta Stripe cadastrada" e de onde a loja tira a conta hoje (EARS-8), e o endereço e o
 * evento do webhook a cadastrar no painel da Stripe (EARS-6). Os campos de senha começam
 * SEMPRE vazios e são limpos depois de cada envio.
 *
 * Spec: docs/modules/pagamentos/changes/2026-11-30-conta-stripe-por-loja-no-admin/ (T6)
 */
import { useState, useEffect } from 'react';
import { CreditCard, X, Loader2, Trash2, Copy } from 'lucide-react';
import api from '@/services/api';
import ConfirmModal from '@/components/ui/ConfirmModal';

export const ORIGEM_TEXTO = {
  cadastro: 'conta cadastrada aqui no painel',
  arquivo: 'arquivo de chaves do servidor (env_path da loja)',
  principal: 'conta principal do servidor (.env)',
  nenhuma: 'nenhuma — a loja não consegue cobrar no cartão',
};

const MODO_TEXTO = { live: 'live (cobrança real)', test: 'teste' };

function formatarData(valor) {
  if (!valor) return '—';
  // O banco grava em UTC ("YYYY-MM-DD HH:MM:SS"): mostra no horário local de quem lê.
  const d = new Date(String(valor).replace(' ', 'T') + (/[zZ+]/.test(String(valor).slice(10)) ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? String(valor) : d.toLocaleString('pt-BR');
}

export default function StripeAccountModal({ store, onClose }) {
  const [conta, setConta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [erroCarga, setErroCarga] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [confirmarRemover, setConfirmarRemover] = useState(false);
  const [removendo, setRemovendo] = useState(false);

  const url = `/admin/stores/${store.id}/stripe_account`;

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const res = await api.get(url);
        if (vivo) setConta(res.data);
      } catch (err) {
        if (vivo) setErroCarga(err.response?.data?.error || 'Erro ao carregar a conta Stripe da loja.');
      } finally {
        if (vivo) setLoading(false);
      }
    })();
    return () => { vivo = false; };
  }, [url]);

  async function handleSalvar(e) {
    e.preventDefault();
    setErro('');
    setAviso('');
    if (!secretKey.trim() || !webhookSecret.trim()) {
      setErro('Preencha a chave secreta e o segredo do webhook.');
      return;
    }
    setSaving(true);
    try {
      const res = await api.put(url, { secret_key: secretKey, webhook_secret: webhookSecret });
      setConta(res.data);
      setAviso('Conta salva. A próxima compra desta loja já sai nela.');
    } catch (err) {
      setErro(err.response?.data?.error || 'Erro ao salvar a conta Stripe.');
    } finally {
      // Os segredos não ficam na tela depois do envio, deu certo ou não.
      setSecretKey('');
      setWebhookSecret('');
      setSaving(false);
    }
  }

  async function handleRemover() {
    setRemovendo(true);
    setErro('');
    setAviso('');
    try {
      const res = await api.delete(url);
      setConta(res.data);
      setAviso('Conta removida.');
    } catch (err) {
      setErro(err.response?.data?.error || 'Erro ao remover a conta Stripe.');
    } finally {
      setRemovendo(false);
      setConfirmarRemover(false);
    }
  }

  function copiar(texto) {
    try { navigator.clipboard?.writeText(texto); } catch { /* sem área de transferência */ }
  }

  const inputCls = 'w-full bg-gray-700 border border-gray-600 text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:border-violet-500 placeholder-gray-500 font-mono';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
      <div className="w-full max-w-xl bg-gray-800 border border-gray-700 rounded-2xl shadow-2xl flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-700 shrink-0">
          <h2 className="font-semibold text-white flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-indigo-400" />
            Conta Stripe — {store.name}
          </h2>
          <button onClick={onClose} aria-label="Fechar" className="text-gray-400 hover:text-white transition-colors">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 px-6 py-4 space-y-4 text-sm">
          {loading && (
            <div className="flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
            </div>
          )}

          {!loading && erroCarga && (
            <p role="alert" className="text-red-400">{erroCarga}</p>
          )}

          {!loading && conta && (
            <>
              {/* Situação atual */}
              <section data-testid="situacao" className="border border-gray-700 rounded-xl p-4 space-y-1">
                {conta.cadastrada ? (
                  <>
                    <p className="text-white font-medium">Conta Stripe cadastrada</p>
                    <p className="text-gray-300">Modo: <span className="text-white">{MODO_TEXTO[conta.mode] || conta.mode}</span></p>
                    <p className="text-gray-300">Chave: <span className="text-white font-mono">····{conta.secret_key_last4}</span></p>
                    <p className="text-gray-300">Salva por: <span className="text-white">{conta.updated_by || '—'}</span></p>
                    <p className="text-gray-300">Em: <span className="text-white">{formatarData(conta.updated_at)}</span></p>
                  </>
                ) : (
                  <>
                    <p className="text-white font-medium">Sem conta Stripe cadastrada</p>
                    <p className="text-gray-300">
                      Hoje a loja cobra pela: <span className="text-white">{ORIGEM_TEXTO[conta.origem] || conta.origem}</span>
                    </p>
                  </>
                )}
              </section>

              {/* Webhook a configurar na Stripe */}
              <section data-testid="webhook" className="border border-gray-700 rounded-xl p-4 space-y-2">
                <p className="text-white font-medium">No painel da Stripe desta conta, crie o webhook:</p>
                <div className="flex items-center gap-2">
                  <span className="text-gray-400 shrink-0">Endereço:</span>
                  <code className="text-white break-all">{conta.webhook_url}</code>
                  <button type="button" onClick={() => copiar(conta.webhook_url)} aria-label="Copiar endereço"
                    className="text-gray-400 hover:text-white shrink-0"><Copy className="h-3.5 w-3.5" /></button>
                </div>
                <p className="text-gray-400">
                  Evento (só este): <code className="text-white">{conta.webhook_evento}</code>
                </p>
                <p className="text-gray-500 text-xs">O segredo de assinatura desse endpoint (whsec_…) vai no campo abaixo.</p>
              </section>

              {/* Cadastro / troca */}
              <form onSubmit={handleSalvar} className="border border-gray-700 rounded-xl p-4 space-y-3" autoComplete="off">
                <p className="text-white font-medium">{conta.cadastrada ? 'Trocar a conta' : 'Cadastrar a conta'}</p>
                <label className="block space-y-1">
                  <span className="text-gray-300">Chave secreta (sk_live_… ou sk_test_…, ou restrita rk_…)</span>
                  <input type="password" name="secret_key" autoComplete="new-password" className={inputCls}
                    value={secretKey} onChange={(e) => setSecretKey(e.target.value)} />
                </label>
                <label className="block space-y-1">
                  <span className="text-gray-300">Segredo do webhook (whsec_…)</span>
                  <input type="password" name="webhook_secret" autoComplete="new-password" className={inputCls}
                    value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} />
                </label>
                {erro && <p role="alert" className="text-red-400">{erro}</p>}
                {aviso && <p role="status" className="text-emerald-400">{aviso}</p>}
                <div className="flex gap-2 justify-end">
                  {conta.cadastrada && (
                    <button type="button" onClick={() => setConfirmarRemover(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600/20 hover:bg-red-600/30 text-red-400">
                      <Trash2 className="h-3.5 w-3.5" /> Remover conta
                    </button>
                  )}
                  <button type="submit" disabled={saving}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white font-medium disabled:opacity-60">
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {saving ? 'Confirmando na Stripe…' : 'Salvar'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>

      {confirmarRemover && (
        <ConfirmModal
          title="Remover conta Stripe"
          message={`Remover a conta Stripe cadastrada da loja "${store.name}"? A próxima compra volta a sair pela ${conta?.origem === 'cadastro' ? 'origem anterior (arquivo do servidor ou conta principal)' : 'origem anterior'}.`}
          confirmLabel="Remover"
          destructive
          loading={removendo}
          onConfirm={handleRemover}
          onCancel={() => setConfirmarRemover(false)}
        />
      )}
    </div>
  );
}
