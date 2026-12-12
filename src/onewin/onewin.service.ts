import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Answer of the 1WIN cash desk API for a deposit or a withdrawal (HTTP 201). */
export interface OneWinCashResult {
  id: number;
  cashId: number;
  amount: number;
  userId: number;
}

/**
 * 1WIN agent cash desk API (https://api.1win.win, header x-api-key).
 * Only two operations exist: credit a player (deposit) and pay out a withdrawal request with the
 * player's confirmation code. There is no player lookup, balance or status call.
 * Errors: 400 CASH01 (invalid input: wrong player ID or code), 403 CASH03 (key missing, wrong or inactive).
 * The key stays on the server (ONEWIN_API_KEY), never in an app or a log.
 */
@Injectable()
export class OneWinService {
  private readonly logger = new Logger(OneWinService.name);

  constructor(private readonly config: ConfigService) {}

  /** True when the agent key is configured: 1WIN is then offered to clients. */
  isConfigured(): boolean {
    return !!this.config.get<string>('ONEWIN_API_KEY')?.trim();
  }

  /**
   * Credits a 1WIN player. `idempotencyKey` must be the same on every retry of the same deposit
   * (the transaction id): the API then never creates the deposit twice.
   */
  deposit(userId: number, amount: number, idempotencyKey: string): Promise<OneWinCashResult> {
    return this.post('/api/v1/client/deposit', { userId, amount }, 'deposit', { 'idempotency-key': idempotencyKey });
  }

  /** Pays out the withdrawal the player requested in 1WIN; the amount comes back in the answer. */
  withdrawal(userId: number, code: number): Promise<OneWinCashResult> {
    return this.post('/api/v1/client/withdrawal', { userId, code }, 'withdrawal');
  }

  private async post(path: string, body: Record<string, number>, event: string, extraHeaders: Record<string, string> = {}) {
    const key = this.config.get<string>('ONEWIN_API_KEY')?.trim();
    if (!key) throw new ServiceUnavailableException('La caisse 1WIN n’est pas configurée (ONEWIN_API_KEY)');
    const baseUrl = (this.config.get<string>('ONEWIN_API_BASE_URL')?.trim() || 'https://api.1win.win').replace(/\/+$/, '');
    const timeout = Number(this.config.get<string>('ONEWIN_API_TIMEOUT_MS') || 15_000);

    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'x-api-key': key, ...extraHeaders },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
    } catch (error) {
      this.logger.error(JSON.stringify({ event: `onewin.${event}.network-error`, errorName: error instanceof Error ? error.name : typeof error }));
      throw new BadGatewayException('Impossible de joindre la caisse 1WIN');
    }

    const text = await response.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text.slice(0, 500); }
    this.logger.log(JSON.stringify({ event: `onewin.${event}.http-response`, status: response.status, body: data }));

    if (!response.ok) {
      throw new BadGatewayException({
        message: 'La caisse 1WIN a refusé la requête',
        upstreamStatus: response.status,
        upstreamResponse: data,
        provider: 'ONEWIN',
      });
    }
    const result = data as Partial<OneWinCashResult> | null;
    if (!result || typeof result !== 'object' || result.id === undefined) {
      throw new BadGatewayException({ message: 'La caisse 1WIN n’a pas confirmé l’opération', upstreamResponse: data, provider: 'ONEWIN' });
    }
    return {
      id: Number(result.id),
      cashId: Number(result.cashId),
      amount: Number(result.amount),
      userId: Number(result.userId),
    };
  }
}
