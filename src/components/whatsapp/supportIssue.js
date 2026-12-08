/**
 * Problema conhecido e memória do chamado: o que o detalhe do chamado e a tela de problemas
 * dizem do MESMO contrato, num lugar só.
 *
 * Contrato das escritas (backend `adminapi.py::_issue_escrita`):
 *   ok      -> 200 {"success": true, ...}
 *   recusa  -> 400 invalido|estado_invalido (campo, motivo), 404 nao_encontrado,
 *              409 bug_de_outro_problema (issue_id) | estado_mudou (estado_atual)
 *   exceção -> 500 {"erro": "Erro ao gravar. Nada foi alterado."}
 *
 * Spec: docs/modules/chatbot-whatsapp/changes/2026-12-07-problema-conhecido-e-historico-do-chamado/
 */
import { utcDay } from '@/utils/format';

export const ESTADO_VARIANT = { aberto: 'yellow', corrigido: 'green', encerrado: 'gray' };

export const TIPO_NOTA_LABEL = { triagem: 'triagem', nota: 'nota', pendencia: 'pendência' };

/** A frase de uma gravação que falhou (EARS-31). Nunca diz "salvo" nem some com o erro. */
export function mensagemDoErro(err) {
  const corpo = err?.response?.data;
  if (!err?.response) return 'Não foi possível gravar: sem resposta do servidor. Confira antes de repetir.';
  if (!corpo || typeof corpo !== 'object') return 'Erro ao gravar. Nada foi alterado.';
  switch (corpo.erro) {
    case 'invalido':
    case 'estado_invalido':
      return corpo.campo
        ? `Recusado: ${corpo.campo} ${corpo.motivo || 'inválido'}.`
        : `Recusado: ${corpo.motivo || 'dado inválido'}.`;
    case 'nao_encontrado':
      return 'Não encontrado: confira o número do chamado ou do problema.';
    case 'bug_de_outro_problema':
      return `Este bug já está ligado ao problema #${corpo.issue_id}.`;
    case 'estado_mudou':
      return `Outra pessoa mudou o estado para "${corpo.estado_atual}" enquanto esta tela estava aberta. Nada foi gravado.`;
    default:
      return typeof corpo.erro === 'string' && corpo.erro ? corpo.erro : 'Erro ao gravar. Nada foi alterado.';
  }
}

/** Link de um erro da telemetria para a tela de erros: conta + o dia UTC do erro, que é o
 * dia que `errordao.list_errors` compara (design, "Telemetria do chamado"). */
export function linkDoErro(conta, time) {
  const dia = utcDay(time);
  const p = new URLSearchParams({ account: String(conta ?? '') });
  if (dia) {
    p.set('start_date', dia);
    p.set('end_date', dia);
  }
  return `/erros?${p}`;
}
