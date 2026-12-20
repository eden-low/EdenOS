import type { LocalEngine, OcrLine } from './geometry'

export type PaddleFailureDiagnostic = Readonly<{
  phase: string | null
  source: 'worker-response' | 'worker-error-event' | 'worker-messageerror' | 'deadline' | 'controller-changed' |
    'worker-construction' | 'post-message' | 'client'
  reason: 'allocation-reported' | 'exception' | null
}>

export class PaddleStageError extends Error {
  readonly code: string
  readonly failure: PaddleFailureDiagnostic
  readonly timing: Readonly<Record<string, number>>
}

export interface PaddleEngine extends LocalEngine {
  readonly startup: Readonly<Record<string, number>>
  close(onTiming?: (timing: Readonly<Record<string, number>>) => void): Promise<void>
  read(image: Blob, onTiming?: (timing: Readonly<Record<string, number>>) => void): Promise<OcrLine[]>
}

export function openPaddle(signal: AbortSignal, base: string): Promise<PaddleEngine>
