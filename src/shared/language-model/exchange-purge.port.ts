/**
 * AS-015. Erases the text of the exchanges (`ai_exchange`) past their days and
 * says how many went; the figures of `ai_run` stay. `ai-gateway` owns the
 * table; the assistant's daily purge asks it here, under its instance lock
 * (AS-619), until the timers have an owner of their own.
 */
export interface AiExchangePurge {
  purgeExchanges(now: Date): Promise<number>;
}
export const AI_EXCHANGE_PURGE = Symbol('AI_EXCHANGE_PURGE');
