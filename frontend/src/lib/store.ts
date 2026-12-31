import type { StateApi } from './api'
import type { AppState } from './types'
import { ConflictError, HttpError } from './api'
import { ServiceError } from './failure'
import { emptyState, hasData, mergeLocalInto, mergeStates, normalize, stable } from './state'

export { stable }

export const LS_KEY = 'cantinho-em-ordem-v1'
const SYNC_KEY = 'cantinho-synced-v1'
const BASE_KEY = 'cantinho-base-v1'
const isUnauthorized = (e: unknown) => e instanceof HttpError && e.status === 401
const SYNC_FAIL_MSG = 'Não consegui salvar na sua conta. Por enquanto seus dados ficam só neste aparelho.'

const safeGet = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const safeSet = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* sem armazenamento local */
  }
}

interface StoreOptions {
  api: StateApi
  onSyncFail?: (msg: string) => void
  /** Separa os dados locais de cada usuário (ex.: o id da conta). */
  namespace?: string
  /** Pausa antes de gravar na conta (ms). */
  debounceMs?: number
  /** Espera antes de tentar de novo após uma falha de rede (ms). */
  retryMs?: () => number
}

/**
 * Guarda o estado do app. Toda mudança passa por `commit`, que grava no aparelho,
 * avisa a interface e (com pequeno atraso) envia para a conta no servidor.
 */
export class Store {
  private state: AppState = emptyState()
  private listeners = new Set<() => void>()
  private api: StateApi
  onSyncFail: (msg: string) => void
  private debounceMs: number
  private retryMs: () => number
  private lsKey: string
  private syncKey: string
  private baseKey: string
  /** Cópia do que a conta tinha na última sincronização: serve de ponto de partida para juntar mudanças. */
  private base: AppState | null = null
  private conflicts = 0
  private writeTimer: ReturnType<typeof setTimeout> | null = null
  private lastSent = ''
  private connected = false
  private connecting = false
  private syncWarned = false
  private syncError: string | null = null
  private failures = 0

  constructor(opts: StoreOptions) {
    this.api = opts.api
    const ns = opts.namespace ? `:${opts.namespace}` : ''
    this.lsKey = LS_KEY + ns
    this.syncKey = SYNC_KEY + ns
    this.baseKey = BASE_KEY + ns
    this.onSyncFail = opts.onSyncFail ?? (() => {})
    this.debounceMs = opts.debounceMs ?? 500
    this.retryMs = opts.retryMs ?? (() => 1500 + Math.random() * 1500)
    this.loadLocal()
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  getState = () => this.state
  private emit() {
    this.listeners.forEach((fn) => fn())
  }

  /** Aplica uma mudança numa cópia do estado e persiste. */
  commit = (mutate?: (draft: AppState) => void) => {
    const next = structuredClone(this.state)
    mutate?.(next)
    this.state = next
    this.saveLocal()
    this.emit()
    if (!this.connected) return
    if (this.writeTimer) clearTimeout(this.writeTimer)
    this.writeTimer = setTimeout(() => void this.flush(), this.debounceMs)
  }

  /** Atualiza contagens de tempo/virada do dia; grava só se algo mudou. */
  refresh = () => {
    const probe = structuredClone(this.state)
    if (normalize(probe)) this.commit((d) => void normalize(d))
    else this.emit()
  }

  // ---------- aparelho ----------
  private loadLocal() {
    try {
      const raw = localStorage.getItem(this.lsKey)
      if (!raw) return
      const s = JSON.parse(raw) as AppState
      if (s && Array.isArray(s.areas)) {
        this.state = s
        if (normalize(this.state)) this.saveLocal()
        const b = safeGet(this.baseKey)
        if (b) {
          const parsed = JSON.parse(b) as AppState
          if (parsed && Array.isArray(parsed.areas)) this.base = parsed
        }
      }
    } catch {
      /* dados locais inválidos: começa do zero */
    }
  }
  private saveLocal() {
    safeSet(this.lsKey, JSON.stringify(this.state))
  }
  private setBase(s: AppState) {
    this.base = structuredClone(s)
    safeSet(this.baseKey, JSON.stringify(s))
  }
  private wasSynced = () => safeGet(this.syncKey) === '1'
  private markSynced = () => safeSet(this.syncKey, '1')

  /** Apaga a cópia local (ao sair da conta, para não deixar dados no aparelho). */
  clearLocal = () => {
    if (this.writeTimer) clearTimeout(this.writeTimer)
    this.writeTimer = null
    try {
      localStorage.removeItem(this.lsKey)
      localStorage.removeItem(this.syncKey)
      localStorage.removeItem(this.baseKey)
    } catch {
      /* sem armazenamento */
    }
  }

  // ---------- conta (servidor) ----------
  /** Problema de sincronização em andamento (mostrado como aviso fixo), ou `null`. */
  getSyncError = () => this.syncError
  private setSyncError(msg: string | null) {
    if (msg === this.syncError) return
    this.syncError = msg
    this.emit()
  }

  private notifySyncFail(e: unknown) {
    // mensagens específicas (limite do plano gratuito, banco fora do ar, sem internet) explicam o motivo
    const msg = e instanceof ServiceError ? `${e.message} Seus dados ficam só neste aparelho por enquanto.` : SYNC_FAIL_MSG
    this.setSyncError(msg)
    if (this.syncWarned) return
    this.syncWarned = true
    this.onSyncFail(msg)
  }

  /** Busca o estado da conta e junta com o que há neste aparelho. */
  connect = async (first = true) => {
    if (this.connecting) return
    this.connecting = true
    try {
      const remote = await this.api.load()
      this.connected = true
      this.applyRemote(remote, first)
      this.setSyncError(null)
    } catch (e) {
      console.error('sync: não conectou', e)
      if (!isUnauthorized(e)) this.notifySyncFail(e)
    } finally {
      this.connecting = false
    }
  }

  /** Reconsulta a conta (ex.: ao voltar para a aba) se não houver gravação pendente. */
  pull = async () => {
    if (!this.connected) return this.connect(true)
    if (this.writeTimer) return
    try {
      this.applyRemote(await this.api.load(), false)
      this.setSyncError(null)
    } catch (e) {
      console.error('sync: erro na leitura', e)
      if (!isUnauthorized(e) && e instanceof ServiceError)
        this.setSyncError(`${e.message} Seus dados ficam só neste aparelho por enquanto.`)
    }
  }

  private applyRemote(remote: AppState | null, first: boolean) {
    if (!remote) {
      if (first && hasData(this.state)) void this.flush()
      return
    }
    const body = stable(remote)
    if (first && !this.base && !this.wasSynced() && hasData(this.state) && body !== stable(this.state)) {
      // primeira conexão deste aparelho: junta o que existia aqui com o que está na conta
      const merged = mergeLocalInto(remote, this.state)
      normalize(merged)
      this.markSynced()
      this.setBase(remote)
      this.state = merged
      this.commit()
      return
    }
    this.markSynced()
    const changedHere = this.base ? stable(this.base) !== stable(this.state) : false
    if (this.base && (this.writeTimer || changedHere)) {
      // há mudanças daqui ainda não enviadas: junta com o que a conta tem agora, sem perder nenhum dos lados
      const merged = mergeStates(this.base, this.state, remote)
      normalize(merged)
      this.setBase(remote)
      this.lastSent = body
      this.state = merged
      if (stable(merged) === body) {
        this.conflicts = 0
        this.saveLocal()
        this.emit()
      } else this.commit()
      return
    }
    if (this.writeTimer || body === stable(this.state)) {
      this.lastSent = body
      if (!this.writeTimer) this.setBase(remote)
      return
    }
    this.state = JSON.parse(JSON.stringify(remote))
    this.lastSent = body
    this.setBase(remote)
    const nch = normalize(this.state)
    if (nch) {
      this.commit()
      return
    }
    this.saveLocal()
    this.emit()
  }

  flush = async (): Promise<void> => {
    this.writeTimer = null
    const body = stable(this.state)
    if (body === this.lastSent) return
    const sent = structuredClone(this.state)
    try {
      await this.api.save(sent)
      this.lastSent = body
      this.setBase(sent)
      this.markSynced()
      this.conflicts = 0
      this.failures = 0
      this.syncWarned = false
      this.setSyncError(null)
    } catch (err) {
      let e: unknown = err
      if (e instanceof ConflictError && this.conflicts++ < 5) {
        // outro aparelho salvou antes: busca o que há na conta, junta com o que mudou aqui e envia de novo
        try {
          this.applyRemote(await this.api.load(), false)
          return
        } catch (e2) {
          e = e2
        }
      }
      console.error('sync: falha ao salvar', e)
      if (isUnauthorized(e)) return // sessão expirou: a tela de login assume
      this.notifySyncFail(e)
      // tenta de novo com espera crescente (até ~1 min), para não martelar um servidor sem cota
      const wait = this.retryMs() * Math.min(2 ** this.failures, 32)
      this.failures++
      if (!this.writeTimer) this.writeTimer = setTimeout(() => void this.flush(), wait)
    }
  }
}
