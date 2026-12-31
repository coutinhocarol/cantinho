import { failureFromResponse, networkFailure } from './failure'
import type { AppState } from './types'

/** Contrato com a API (`/api/state`). */
export interface StateApi {
  /** Estado salvo na conta, ou `null` se ainda não existe. */
  load(): Promise<AppState | null>
  save(state: AppState): Promise<void>
}

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** A conta já tem dados mais novos que os lidos por este aparelho (outro aparelho salvou antes). */
export class ConflictError extends Error {
  constructor() {
    super('Os dados mudaram em outro aparelho')
  }
}

export function createHttpApi(base = '/api', onUnauthorized?: () => void): StateApi {
  /** Versão dos dados lida por último: vai em If-Match na gravação, e o servidor recusa se já mudou. */
  let rev = 0
  /** Faz a requisição e transforma falhas em erros com mensagem clara (limite, banco fora, rede). */
  async function call(path: string, init?: RequestInit): Promise<Response> {
    let res: Response
    try {
      // cache: 'no-store' — nunca mostrar dados de uma resposta guardada pelo navegador
      res = await fetch(`${base}${path}`, { ...init, cache: 'no-store' })
    } catch {
      throw networkFailure()
    }
    if (res.status === 401) onUnauthorized?.()
    if (!res.ok && res.status !== 401) {
      const failure = await failureFromResponse(res)
      if (failure) throw failure
    }
    return res
  }
  return {
    async load() {
      const res = await call('/state', { headers: { Accept: 'application/json' } })
      if (res.ok) rev = Number(res.headers.get('X-State-Rev')) || 0
      if (res.status === 204 || res.status === 404) return null
      if (!res.ok) throw new HttpError(res.status, `GET /state falhou (${res.status})`)
      return (await res.json()) as AppState
    },
    async save(state) {
      const res = await call('/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'If-Match': String(rev) },
        body: JSON.stringify(state),
      })
      if (res.status === 409) throw new ConflictError()
      if (res.ok) rev = Number(res.headers.get('X-State-Rev')) || rev
      if (!res.ok) throw new HttpError(res.status, `PUT /state falhou (${res.status})`)
    },
  }
}
