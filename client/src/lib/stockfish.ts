import { Chess } from 'chess.js';
import type { MoveClassification } from '../../../shared/src/types.js';

export type EngineTier = 'lite' | 'full';
export type EngineDepthPreset = 12 | 16 | 20;
export type BotStrength = 1200 | 1600 | 2000 | 2400 | 'max';

export interface EngineLine {
  multipv: number;
  uci: string;
  san: string;
  evalWhiteCp: number;
  mateWhite: number | null;
  pvUci: string[];
  pvSan: string[];
  depth: number;
}

export interface EngineAnalysis {
  fen: string;
  evalWhiteCp: number;
  mateWhite: number | null;
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  depth: number;
  lines: EngineLine[];
  engineReady: boolean;
  engineLabel: string;
}

export interface MoveEvaluation {
  playedUci: string;
  playedSan: string;
  classification: MoveClassification;
  cpLoss: number;
  evalBeforeWhiteCp: number;
  evalAfterWhiteCp: number;
  mateAfterWhite: number | null;
  bestMoveUci: string;
  bestMoveSan: string;
  bestLineSan: string[];
  refutationLineSan: string[];
  isTopMove: boolean;
}

function uciListToSan(fen: string, uciList: string[], maxPlies = 6): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (let i = 0; i < Math.min(uciList.length, maxPlies); i++) {
    const uci = uciList[i];
    if (!uci || uci.length < 4) break;
    try {
      const m = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
      });
      if (!m) break;
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}

function scoreToCp(cp: number, mate: number | null): number {
  if (mate !== null) {
    return mate > 0 ? 10000 - mate * 50 : -10000 - mate * 50;
  }
  return cp;
}

export function formatEvalLabel(evalWhiteCp: number, mateWhite: number | null): string {
  if (mateWhite !== null) {
    return mateWhite > 0 ? `+M${Math.abs(mateWhite)}` : `-M${Math.abs(mateWhite)}`;
  }
  const pawns = evalWhiteCp / 100;
  if (Math.abs(pawns) < 0.05) return '0.0';
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

class StockfishService {
  private worker: Worker | null = null;
  private initPromise: Promise<boolean> | null = null;
  private isReady = false;
  private queue: Promise<unknown> = Promise.resolve();
  private messageListeners = new Set<(line: string) => void>();

  private tier: EngineTier = 'lite';
  private depthPreset: EngineDepthPreset = 12;
  private activeMultiThreaded = false;
  private activeThreads = 1;

  public setConfig(config: { tier?: EngineTier; depth?: EngineDepthPreset }): void {
    const tierChanged = config.tier !== undefined && config.tier !== this.tier;
    if (config.tier !== undefined) this.tier = config.tier;
    if (config.depth !== undefined) this.depthPreset = config.depth;

    if (tierChanged) {
      this.resetWorker();
    }
  }

  public getConfig(): { tier: EngineTier; depth: EngineDepthPreset; canMultiThread: boolean; label: string } {
    const canMultiThread =
      typeof window !== 'undefined' && Boolean(window.crossOriginIsolated) && typeof SharedArrayBuffer !== 'undefined';
    const label =
      this.tier === 'full'
        ? this.activeMultiThreaded || canMultiThread
          ? `Stockfish 18 Full (${this.activeThreads > 1 ? `${this.activeThreads} threads` : 'multi-thread'})`
          : 'Stockfish 18 Full NNUE'
        : 'Stockfish 18 Lite';
    return { tier: this.tier, depth: this.depthPreset, canMultiThread, label };
  }

  private resetWorker(): void {
    if (this.worker) {
      try {
        this.worker.postMessage('stop');
        this.worker.terminate();
      } catch {
        // ignore termination error
      }
      this.worker = null;
    }
    this.isReady = false;
    this.initPromise = null;
    this.activeMultiThreaded = false;
    this.activeThreads = 1;
  }

  private getWorkerScriptUrl(): { url: string; multiThread: boolean; threads: number } {
    const canMultiThread =
      typeof window !== 'undefined' &&
      Boolean(window.crossOriginIsolated) &&
      typeof SharedArrayBuffer !== 'undefined';

    if (this.tier === 'full') {
      if (canMultiThread) {
        const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
        const threads = Math.max(2, Math.min(4, Math.floor(cores / 2) || 2));
        return { url: '/engine/stockfish-18.js', multiThread: true, threads };
      }
      return { url: '/engine/stockfish-18-single.js', multiThread: false, threads: 1 };
    }
    return { url: '/engine/stockfish-18-lite-single.js', multiThread: false, threads: 1 };
  }

  private defaultMovetimeForDepth(depth: number): number {
    if (depth >= 20) return 4500;
    if (depth >= 16) return 2200;
    if (depth >= 13) return 1200;
    return 950;
  }

  public async ensureReady(): Promise<boolean> {
    if (this.isReady && this.worker) return true;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise<boolean>((resolve) => {
      if (typeof Worker === 'undefined') {
        resolve(false);
        return;
      }

      const spec = this.getWorkerScriptUrl();
      // Full 108MB NNUE WASM takes longer to download & compile on first launch
      const initTimeoutMs = this.tier === 'full' ? 45000 : 12000;

      try {
        const worker = new Worker(spec.url);
        this.worker = worker;

        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          this.isReady = ok;
          if (ok) {
            this.activeMultiThreaded = spec.multiThread;
            this.activeThreads = spec.threads;
          }
          clearTimeout(timeoutId);
          resolve(ok);
        };

        const timeoutId = setTimeout(() => finish(false), initTimeoutMs);

        worker.onmessage = (event: MessageEvent) => {
          const text = typeof event.data === 'string' ? event.data : String(event.data ?? '');
          for (const rawLine of text.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line) continue;
            if (!settled && line === 'uciok') {
              if (spec.multiThread) {
                worker.postMessage(`setoption name Threads value ${spec.threads}`);
              }
              worker.postMessage(`setoption name Hash value ${this.tier === 'full' ? 64 : 16}`);
              worker.postMessage('isready');
            } else if (!settled && line === 'readyok') {
              finish(true);
            }
            for (const listener of this.messageListeners) {
              listener(line);
            }
          }
        };

        worker.onerror = () => {
          finish(false);
        };

        worker.postMessage('uci');
      } catch {
        resolve(false);
      }
    });

    return this.initPromise;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  public analyzePosition(
    fen: string,
    options: {
      depth?: number;
      multiPv?: number;
      movetimeMs?: number;
      signal?: AbortSignal;
      onProgress?: (partial: EngineAnalysis) => void;
    } = {}
  ): Promise<EngineAnalysis> {
    const depth = options.depth ?? this.depthPreset;
    const multiPv = options.multiPv ?? 3;
    const movetimeMs = options.movetimeMs ?? this.defaultMovetimeForDepth(depth);
    const signal = options.signal;
    const onProgress = options.onProgress;

    return this.enqueue(async () => {
      if (signal?.aborted) {
        return this.fallbackAnalysis(fen);
      }

      const ready = await this.ensureReady();
      const chess = new Chess(fen);
      const turnMultiplier = chess.turn() === 'w' ? 1 : -1;

      if (!ready || !this.worker || signal?.aborted) {
        return this.fallbackAnalysis(fen);
      }

      return new Promise<EngineAnalysis>((resolve) => {
        const worker = this.worker!;
        const pvMap = new Map<number, EngineLine>();
        let bestMoveFromEngine: string | null = null;
        let maxDepth = 0;
        let done = false;
        let lastEmitAt = 0;
        let abortFallbackTimer: ReturnType<typeof setTimeout> | null = null;

        const buildSnapshot = (): EngineAnalysis => {
          const lines = [...pvMap.values()].sort((a, b) => a.multipv - b.multipv);
          const top = lines[0];
          const bestUci = top?.uci ?? bestMoveFromEngine;
          const bestSan = top?.san ?? (bestUci ? uciListToSan(fen, [bestUci], 1)[0] ?? null : null);
          return {
            fen,
            evalWhiteCp: top?.evalWhiteCp ?? 0,
            mateWhite: top?.mateWhite ?? null,
            bestMoveUci: bestUci,
            bestMoveSan: bestSan,
            depth: maxDepth || depth,
            lines,
            engineReady: true,
            engineLabel: this.getConfig().label,
          };
        };

        const cleanupAndResolve = () => {
          if (done) return;
          done = true;
          this.messageListeners.delete(onLine);
          clearTimeout(hardTimeout);
          if (abortFallbackTimer) clearTimeout(abortFallbackTimer);
          if (signal) {
            signal.removeEventListener('abort', onAbort);
          }
          resolve(buildSnapshot());
        };

        const onAbort = () => {
          try {
            worker.postMessage('stop');
          } catch {
            // ignore
          }
          // Wait briefly for Stockfish's matching `bestmove` so the next queued search stays 100% in sync
          abortFallbackTimer = setTimeout(cleanupAndResolve, 140);
        };

        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }

        const hardTimeout = setTimeout(() => {
          worker.postMessage('stop');
          setTimeout(cleanupAndResolve, 150);
        }, movetimeMs + 1800);

        const onLine = (line: string) => {
          if (line.startsWith('info ') && line.includes(' pv ')) {
            if (signal?.aborted) return;
            const depthMatch = /\bdepth\s+(\d+)/.exec(line);
            const multipvMatch = /\bmultipv\s+(\d+)/.exec(line);
            const cpMatch = /\bscore\s+cp\s+(-?\d+)/.exec(line);
            const mateMatch = /\bscore\s+mate\s+(-?\d+)/.exec(line);
            const pvMatch = /\bpv\s+(.+)$/.exec(line);

            if (!pvMatch) return;
            const curDepth = depthMatch ? Number(depthMatch[1]) : 1;
            const mpv = multipvMatch ? Number(multipvMatch[1]) : 1;
            const pvUci = pvMatch[1].trim().split(/\s+/);
            const firstUci = pvUci[0];
            if (!firstUci || firstUci.length < 4) return;

            if (curDepth > maxDepth) maxDepth = curDepth;

            const rawCp = cpMatch ? Number(cpMatch[1]) : 0;
            const rawMate = mateMatch ? Number(mateMatch[1]) : null;
            const evalWhiteCp =
              rawMate !== null ? scoreToCp(0, rawMate * turnMultiplier) : rawCp * turnMultiplier;
            const mateWhite = rawMate !== null ? rawMate * turnMultiplier : null;

            const pvSan = uciListToSan(fen, pvUci, 8);
            if (pvSan.length === 0) return;

            pvMap.set(mpv, {
              multipv: mpv,
              uci: firstUci,
              san: pvSan[0],
              evalWhiteCp,
              mateWhite,
              pvUci,
              pvSan,
              depth: curDepth,
            });

            if (onProgress && curDepth >= 6) {
              const now = Date.now();
              if (now - lastEmitAt >= 120 && pvMap.has(1)) {
                lastEmitAt = now;
                onProgress(buildSnapshot());
              }
            }
          } else if (line.startsWith('bestmove ')) {
            const parts = line.split(/\s+/);
            if (parts[1] && parts[1] !== '(none)') {
              bestMoveFromEngine = parts[1];
            }
            cleanupAndResolve();
          }
        };

        this.messageListeners.add(onLine);
        worker.postMessage(`setoption name MultiPV value ${multiPv}`);
        worker.postMessage(`position fen ${fen}`);
        worker.postMessage(`go depth ${depth} movetime ${movetimeMs}`);
      });
    });
  }

  public async evaluateUserMove(
    fenBefore: string,
    playedUci: string,
    options: { depth?: number; movetimeMs?: number } = {}
  ): Promise<MoveEvaluation> {
    const depth = options.depth ?? this.depthPreset;
    const movetimeMs = options.movetimeMs ?? this.defaultMovetimeForDepth(depth);

    const chess = new Chess(fenBefore);
    const moverColor = chess.turn();
    const moverSign = moverColor === 'w' ? 1 : -1;

    const move = chess.move({
      from: playedUci.slice(0, 2),
      to: playedUci.slice(2, 4),
      promotion: playedUci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
    });
    if (!move) {
      throw new Error(`Illegal move ${playedUci}`);
    }
    const fenAfter = chess.fen();

    const beforeAnalysis = await this.analyzePosition(fenBefore, { depth, multiPv: 3, movetimeMs });
    const afterAnalysis = chess.isGameOver()
      ? {
          fen: fenAfter,
          evalWhiteCp: chess.isCheckmate() ? moverSign * 10000 : 0,
          mateWhite: chess.isCheckmate() ? moverSign : null,
          bestMoveUci: null,
          bestMoveSan: null,
          depth,
          lines: [],
          engineReady: beforeAnalysis.engineReady,
          engineLabel: beforeAnalysis.engineLabel,
        }
      : await this.analyzePosition(fenAfter, {
          depth: Math.max(10, depth - 1),
          multiPv: 1,
          movetimeMs: Math.round(movetimeMs * 0.8),
        });

    const bestLine = beforeAnalysis.lines[0];
    const bestMoveUci = bestLine?.uci ?? beforeAnalysis.bestMoveUci ?? playedUci;
    const bestMoveSan = bestLine?.san ?? beforeAnalysis.bestMoveSan ?? move.san;

    const bestForMover = scoreToCp(beforeAnalysis.evalWhiteCp, beforeAnalysis.mateWhite) * moverSign;
    const afterForMover = scoreToCp(afterAnalysis.evalWhiteCp, afterAnalysis.mateWhite) * moverSign;

    const isTopMove =
      playedUci === bestMoveUci ||
      beforeAnalysis.lines.some(
        (l) =>
          l.uci === playedUci &&
          Math.abs(scoreToCp(l.evalWhiteCp, l.mateWhite) * moverSign - bestForMover) <= 18
      );

    const cpLoss = isTopMove ? 0 : Math.max(0, Math.round(bestForMover - afterForMover));

    let classification: MoveClassification;
    if (isTopMove || cpLoss <= 18) classification = 'best';
    else if (cpLoss <= 45) classification = 'great';
    else if (cpLoss <= 95) classification = 'playable';
    else if (cpLoss <= 175) classification = 'inaccuracy';
    else if (cpLoss <= 310) classification = 'mistake';
    else classification = 'blunder';

    return {
      playedUci,
      playedSan: move.san,
      classification,
      cpLoss,
      evalBeforeWhiteCp: beforeAnalysis.evalWhiteCp,
      evalAfterWhiteCp: afterAnalysis.evalWhiteCp,
      mateAfterWhite: afterAnalysis.mateWhite,
      bestMoveUci,
      bestMoveSan,
      bestLineSan: bestLine?.pvSan ?? [bestMoveSan],
      refutationLineSan: afterAnalysis.lines[0]?.pvSan ?? [],
      isTopMove,
    };
  }

  public async pickSurpriseOpponentMove(
    fen: string,
    bookUcis: string[]
  ): Promise<{ uci: string; san: string } | null> {
    const analysis = await this.analyzePosition(fen, { depth: 10, multiPv: 6, movetimeMs: 750 });
    const bookSet = new Set(bookUcis);
    const chess = new Chess(fen);
    const moverSign = chess.turn() === 'w' ? 1 : -1;

    const topScore =
      analysis.lines.length > 0
        ? scoreToCp(analysis.lines[0].evalWhiteCp, analysis.lines[0].mateWhite) * moverSign
        : 0;

    const candidates = analysis.lines.filter((line) => {
      if (bookSet.has(line.uci)) return false;
      const loss = topScore - scoreToCp(line.evalWhiteCp, line.mateWhite) * moverSign;
      return loss >= 10 && loss <= 240;
    });

    if (candidates.length > 0) {
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      return { uci: picked.uci, san: picked.san };
    }

    const anyAlt = analysis.lines.find((l) => !bookSet.has(l.uci));
    if (anyAlt) {
      return { uci: anyAlt.uci, san: anyAlt.san };
    }

    return null;
  }

  /**
   * Picks a sparring move calibrated to a target club Elo (1200–2400) or full Max Stockfish 18 strength.
   */
  public async pickBotMove(
    fen: string,
    targetStrength: BotStrength = 1600
  ): Promise<{ uci: string; san: string; evalWhiteCp: number; mateWhite: number | null } | null> {
    const chess = new Chess(fen);
    if (chess.isGameOver()) return null;

    const isMax = targetStrength === 'max';
    const depth = isMax
      ? Math.max(16, this.depthPreset)
      : targetStrength >= 2400
        ? 13
        : targetStrength >= 2000
          ? 11
          : targetStrength >= 1600
            ? 9
            : 8;
    const multiPv = isMax || targetStrength >= 2400 ? 1 : targetStrength >= 2000 ? 3 : 5;
    const movetimeMs = isMax ? Math.max(1800, this.defaultMovetimeForDepth(depth)) : targetStrength >= 2400 ? 750 : 550;

    const analysis = await this.analyzePosition(fen, { depth, multiPv, movetimeMs });
    if (analysis.lines.length === 0) {
      const legal = chess.moves({ verbose: true });
      const first = legal[0];
      if (!first) return null;
      return {
        uci: `${first.from}${first.to}${first.promotion ?? ''}`,
        san: first.san,
        evalWhiteCp: 0,
        mateWhite: null,
      };
    }

    if (isMax || targetStrength >= 2400 || analysis.lines.length === 1) {
      const top = analysis.lines[0];
      return {
        uci: top.uci,
        san: top.san,
        evalWhiteCp: top.evalWhiteCp,
        mateWhite: top.mateWhite,
      };
    }

    const moverSign = chess.turn() === 'w' ? 1 : -1;
    const topScore = scoreToCp(analysis.lines[0].evalWhiteCp, analysis.lines[0].mateWhite) * moverSign;
    const maxAllowedLoss = targetStrength === 2000 ? 35 : targetStrength === 1600 ? 95 : 190;

    const pool = analysis.lines.filter((line) => {
      const score = scoreToCp(line.evalWhiteCp, line.mateWhite) * moverSign;
      return topScore - score <= maxAllowedLoss;
    });

    const candidates = pool.length > 0 ? pool : [analysis.lines[0]];
    const weights = candidates.map((_, idx) =>
      targetStrength === 2000 ? Math.pow(0.45, idx) : targetStrength === 1600 ? Math.pow(0.65, idx) : Math.pow(0.85, idx)
    );
    const totalW = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * totalW;
    let chosen = candidates[0];
    for (let i = 0; i < candidates.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        chosen = candidates[i];
        break;
      }
    }

    return {
      uci: chosen.uci,
      san: chosen.san,
      evalWhiteCp: chosen.evalWhiteCp,
      mateWhite: chosen.mateWhite,
    };
  }

  private fallbackAnalysis(fen: string): EngineAnalysis {
    const chess = new Chess(fen);
    const moves = chess.moves({ verbose: true });
    const first = moves[0];
    return {
      fen,
      evalWhiteCp: 0,
      mateWhite: null,
      bestMoveUci: first ? `${first.from}${first.to}${first.promotion ?? ''}` : null,
      bestMoveSan: first?.san ?? null,
      depth: 1,
      lines: first
        ? [
            {
              multipv: 1,
              uci: `${first.from}${first.to}${first.promotion ?? ''}`,
              san: first.san,
              evalWhiteCp: 0,
              mateWhite: null,
              pvUci: [`${first.from}${first.to}${first.promotion ?? ''}`],
              pvSan: [first.san],
              depth: 1,
            },
          ]
        : [],
      engineReady: false,
      engineLabel: 'Fallback',
    };
  }
}

export const stockfish = new StockfishService();
