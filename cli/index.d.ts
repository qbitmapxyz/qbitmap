export declare const DEFAULT_BASE: string;

export interface RequestOptions {
  /** API host. Default https://qbitmap.xyz */
  base?: string;
  /** Give up after this many milliseconds. Default 30000. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export declare class QbitmapError extends Error {
  status: number;
  retryAfter?: number;
}

export declare function isAddress(value: unknown): boolean;

/** Grade a Robinhood Chain wallet. Resolves to the JSON documented at https://qbitmap.xyz/api/ */
export declare function scan(address: string, options?: RequestOptions): Promise<Record<string, any> & {
  address: string;
  grade: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | null;
  score: number | null;
  totalUsd: number;
  authorities: Array<Record<string, any>>;
  fixes: Array<{ id: string; urgency: string; text: string; why?: string }>;
}>;

/** A verdict on a contract before you approve it. */
export declare function check(address: string, options?: RequestOptions): Promise<Record<string, any> & {
  level: 'hold' | 'careful' | 'stop' | 'unknown';
  title: string;
}>;

/** The protocol control board with the quantum-claims check. */
export declare function board(options?: RequestOptions): Promise<Record<string, any>>;

export declare function resultUrl(address: string, base?: string): string;
