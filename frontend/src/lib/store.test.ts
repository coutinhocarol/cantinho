import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConflictError, type StateApi } from './api'
import { emptyState } from './state'
import { LS_KEY, Store, stable } from './store'
import type { AppState, Area } from './types'

const NOW = new Date(2026, 9, 21, 12, 0, 0)

const area = (id: string, name = id): Area => ({
  id,
  name,
  emoji: '✨',
  routines: [
    {
      id: id + '-r',
      name: '',
      period: { type: 'interval', every: 7, unit: 'days' },
      lastDone: null,
      history: [],
      createdAt: NOW.getTime(),
    },
  ],
  createdAt: NOW.getTime(),
  order: 0,
})

function fakeApi(remote: AppState | null = null) {
  const api = {
    remote,
    load: vi.fn(async () => (api.remote ? structuredClone(api.remote) : null)),
    save: vi.fn(async (s: AppState) => {
      api.remote = structuredClone(s)
    }),
  }
  return api satisfies StateApi & { remote: AppState | null }
}

const seedLocal = (s: AppState) => localStorage.setItem(LS_KEY, JSON.stringify(s))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

describe('Store', () => {
  it('carrega o que está salvo no aparelho', () => {
    const s = emptyState()
    s.areas = [area('a')]
    seedLocal(s)
    const store = new Store({ api: fakeApi() })
    expect(store.getState().areas.map((a) => a.id)).toEqual(['a'])
  })

  it('ignora dados locais corrompidos', () => {
    localStorage.setItem(LS_KEY, '{nao-e-json')
    const store = new Store({ api: fakeApi() })
    expect(store.getState().areas).toEqual([])
  })

  it('commit grava no aparelho, e avisa quem escuta', () => {
    const store = new Store({ api: fakeApi() })
    const listener = vi.fn()
    store.subscribe(listener)
    store.commit((d) => {
      d.areas.push(area('a'))
    })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(JSON.parse(localStorage.getItem(LS_KEY)!).areas).toHaveLength(1)
  })

  it('não grava na conta antes de conectar', async () => {
    const api = fakeApi()
    const store = new Store({ api })
    store.commit((d) => void d.areas.push(area('a')))
    await vi.advanceTimersByTimeAsync(2000)
    expect(api.save).not.toHaveBeenCalled()
  })

  it('depois de conectar, junta várias mudanças em uma gravação', async () => {
    const api = fakeApi()
    const store = new Store({ api, debounceMs: 500 })
    await store.connect()
    store.commit((d) => void d.areas.push(area('a')))
    store.commit((d) => void d.areas.push(area('b')))
    await vi.advanceTimersByTimeAsync(499)
    expect(api.save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(api.save).toHaveBeenCalledTimes(1)
    expect(api.remote!.areas.map((a) => a.id)).toEqual(['a', 'b'])
  })

  it('conta vazia + dados no aparelho: envia o que existe aqui', async () => {
    const s = emptyState()
    s.areas = [area('a')]
    seedLocal(s)
    const api = fakeApi(null)
    const store = new Store({ api })
    await store.connect()
    expect(api.save).toHaveBeenCalledTimes(1)
    expect(api.remote!.areas.map((a) => a.id)).toEqual(['a'])
  })

  it('aparelho vazio: adota o estado da conta', async () => {
    const remote = emptyState()
    remote.areas = [area('r')]
    const store = new Store({ api: fakeApi(remote) })
    await store.connect()
    expect(store.getState().areas.map((a) => a.id)).toEqual(['r'])
  })

  it('primeira conexão com dados dos dois lados: junta e envia o resultado', async () => {
    const local = emptyState()
    local.areas = [area('l')]
    seedLocal(local)
    const remote = emptyState()
    remote.areas = [area('r')]
    const api = fakeApi(remote)
    const store = new Store({ api, debounceMs: 10 })
    await store.connect()
    await vi.advanceTimersByTimeAsync(20)
    expect(store.getState().areas.map((a) => a.id)).toEqual(['r', 'l'])
    expect(api.remote!.areas.map((a) => a.id)).toEqual(['r', 'l'])
  })

  it('depois de sincronizado uma vez, a conta manda (sem juntar de novo)', async () => {
    localStorage.setItem('cantinho-synced-v1', '1')
    const local = emptyState()
    local.areas = [area('l')]
    seedLocal(local)
    const remote = emptyState()
    remote.areas = [area('r')]
    const store = new Store({ api: fakeApi(remote) })
    await store.connect()
    expect(store.getState().areas.map((a) => a.id)).toEqual(['r'])
  })

  it('pull traz mudanças feitas em outro aparelho', async () => {
    const remote = emptyState()
    remote.areas = [area('r')]
    const api = fakeApi(remote)
    const store = new Store({ api })
    await store.connect()
    api.remote!.areas.push(area('outro-aparelho'))
    await store.pull()
    expect(store.getState().areas.map((a) => a.id)).toEqual(['r', 'outro-aparelho'])
  })

  it('pull não atropela uma gravação pendente', async () => {
    const remote = emptyState()
    remote.areas = [area('r')]
    const api = fakeApi(remote)
    const store = new Store({ api })
    await store.connect()
    store.commit((d) => void d.areas.push(area('novo')))
    api.remote!.areas = []
    await store.pull()
    expect(store.getState().areas.map((a) => a.id)).toEqual(['r', 'novo'])
  })

  it('falha ao salvar: avisa uma única vez, mantém os dados e tenta de novo', async () => {
    const api = fakeApi()
    const onSyncFail = vi.fn()
    const store = new Store({ api, onSyncFail, debounceMs: 10, retryMs: () => 1000 })
    await store.connect()
    api.save.mockRejectedValueOnce(new Error('rede')).mockRejectedValueOnce(new Error('rede'))
    store.commit((d) => void d.areas.push(area('a')))
    await vi.advanceTimersByTimeAsync(20)
    expect(onSyncFail).toHaveBeenCalledTimes(1)
    expect(store.getState().areas).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1000) // 1ª nova tentativa (falha de novo)
    expect(onSyncFail).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1900) // a espera dobrou: ainda não tentou
    expect(api.remote).toBeNull()
    await vi.advanceTimersByTimeAsync(200)
    expect(api.remote!.areas.map((a) => a.id)).toEqual(['a'])
  })

  it('não consegue conectar: avisa e segue funcionando só neste aparelho', async () => {
    const api = fakeApi()
    api.load.mockRejectedValueOnce(new Error('offline'))
    const onSyncFail = vi.fn()
    const store = new Store({ api, onSyncFail })
    await store.connect()
    expect(onSyncFail).toHaveBeenCalledWith(expect.stringContaining('só neste aparelho'))
    store.commit((d) => void d.areas.push(area('a')))
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.save).not.toHaveBeenCalled()
    // na próxima tentativa conecta de verdade
    await store.pull()
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.remote!.areas.map((a) => a.id)).toEqual(['a'])
  })

  it('refresh só grava quando a data virou', () => {
    const s = emptyState()
    s.events.push({
      id: 'e', title: 'Dentista', date: '2026-10-20', origin: '2026-10-20', allDay: true,
      start: '', end: '', repeat: 'none', notes: '', doneDates: [], createdAt: 1,
    })
    seedLocal(s)
    const store = new Store({ api: fakeApi() })
    // o carregamento já faz a virada do dia
    expect(store.getState().missed).toHaveLength(1)
    const listener = vi.fn()
    store.subscribe(listener)
    store.refresh()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('stable', () => {
  it('ignora a ordem das chaves', () => {
    expect(stable({ a: 1, b: { d: 1, c: 2 } })).toBe(stable({ b: { c: 2, d: 1 }, a: 1 }))
  })
  it('respeita a ordem dos arrays', () => {
    expect(stable([1, 2])).not.toBe(stable([2, 1]))
  })
})

/** Servidor de mentira com versão: recusa gravar a partir de uma versão que não é a atual. */
function revApi(remote: AppState | null) {
  const api = {
    remote,
    rev: remote ? 1 : 0,
    mine: 0,
    load: vi.fn(async () => {
      api.mine = api.rev
      return api.remote ? structuredClone(api.remote) : null
    }),
    save: vi.fn(async (s: AppState) => {
      if (api.mine !== api.rev) throw new ConflictError()
      api.remote = structuredClone(s)
      api.mine = ++api.rev
    }),
    /** Outro aparelho salva. */
    other(mutate: (d: AppState) => void) {
      const d = structuredClone(api.remote ?? emptyState())
      mutate(d)
      api.remote = d
      api.rev++
    },
  }
  return api
}

describe('Store: aparelho desatualizado', () => {
  const seeded = () => {
    const s = emptyState()
    s.areas = [area('a'), area('b')]
    return s
  }
  const titles = (s: AppState) => s.areas.map((a) => a.id).sort()

  it('uma mudança feita aqui não apaga o que outro aparelho salvou', async () => {
    const api = revApi(seeded())
    const store = new Store({ api, debounceMs: 100 })
    await store.connect()
    api.other((d) => void d.areas.push(area('c'))) // outro aparelho cria a área c
    store.commit((d) => void d.areas.push(area('d'))) // este (desatualizado) cria a d
    await vi.advanceTimersByTimeAsync(400)
    expect(titles(api.remote!)).toEqual(['a', 'b', 'c', 'd'])
    expect(titles(store.getState())).toEqual(['a', 'b', 'c', 'd'])
  })

  it('o que foi apagado em outro aparelho não volta', async () => {
    const api = revApi(seeded())
    const store = new Store({ api, debounceMs: 100 })
    await store.connect()
    api.other((d) => void (d.areas = d.areas.filter((a) => a.id !== 'b'))) // apagou a b lá
    store.commit((d) => void d.areas.push(area('d')))
    await vi.advanceTimersByTimeAsync(400)
    expect(titles(api.remote!)).toEqual(['a', 'd'])
  })

  it('o que foi apagado aqui continua apagado, mesmo que outro aparelho tenha salvo', async () => {
    const api = revApi(seeded())
    const store = new Store({ api, debounceMs: 100 })
    await store.connect()
    api.other((d) => void d.areas.push(area('c')))
    store.commit((d) => void (d.areas = d.areas.filter((a) => a.id !== 'a')))
    await vi.advanceTimersByTimeAsync(400)
    expect(titles(api.remote!)).toEqual(['b', 'c'])
  })

  it('ao abrir, com mudanças só deste aparelho guardadas, junta em vez de sobrescrever', async () => {
    const api = revApi(seeded())
    const first = new Store({ api, debounceMs: 100 })
    await first.connect() // deixa a cópia-base guardada no aparelho
    first.commit((d) => void d.areas.push(area('d'))) // mudança feita sem rede: fica só aqui
    api.other((d) => void d.areas.push(area('c')))
    const reopened = new Store({ api, debounceMs: 100 }) // abre o app de novo
    await reopened.connect()
    await vi.advanceTimersByTimeAsync(400)
    expect(titles(api.remote!)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('sem mudanças aqui, adota o que a conta tem', async () => {
    const api = revApi(seeded())
    const store = new Store({ api })
    await store.connect()
    api.other((d) => void d.areas.push(area('c')))
    await store.pull()
    expect(titles(store.getState())).toEqual(['a', 'b', 'c'])
    expect(api.save).not.toHaveBeenCalled()
  })
})
