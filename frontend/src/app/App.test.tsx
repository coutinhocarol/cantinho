import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StateApi } from '../lib/api'
import { emptyState } from '../lib/state'
import { LS_KEY, Store } from '../lib/store'
import type { AppState, Area, CalEvent, Routine, Task } from '../lib/types'
import { DAY, ymd } from '../lib/time'
import App from './App'

vi.mock('../lib/images', () => ({
  prepareImage: vi.fn(async (f: Blob) => f),
  uploadImage: vi.fn(async () => 'img-1'),
  imageUrl: (id: string) => `/api/images/${id}`,
}))

const now = () => Date.now()

/** Área com uma rotina; `period`, `lastDone` e `forceDue` ajustam essa rotina. */
const area = (
  id: string,
  name: string,
  over: Partial<Area> & Partial<Pick<Routine, 'period' | 'lastDone' | 'forceDue'>> = {},
): Area => {
  const { period, lastDone, forceDue, ...rest } = over
  return {
    id,
    name,
    emoji: '🏠',
    routines: [
      {
        id: id + '-r',
        name: '',
        period: period ?? { type: 'interval', every: 7, unit: 'days' },
        lastDone: lastDone === undefined ? now() - 2 * DAY : lastDone,
        history: [],
        createdAt: now() - 30 * DAY,
        ...(forceDue ? { forceDue } : {}),
      },
    ],
    createdAt: now() - 30 * DAY,
    order: 0,
    ...rest,
  }
}

const task = (id: string, title: string, areaId: string, over: Partial<Task> = {}): Task => ({
  id,
  title,
  areaId,
  notes: '',
  due: '',
  createdAt: now(),
  ...over,
})

function setup(seed?: (s: AppState) => void) {
  const s = emptyState()
  s.moods.push({ date: ymd(new Date()), mood: 'bom' })
  seed?.(s)
  localStorage.setItem(LS_KEY, JSON.stringify(s))
  const api: StateApi = { load: vi.fn(async () => null), save: vi.fn(async () => {}) }
  const store = new Store({ api })
  const user = userEvent.setup()
  render(<App store={store} />)
  return { store, user, api }
}

const goTo = (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(screen.getByRole('tab', { name }))

describe('Início (Bora)', () => {
  it('sem áreas: convida a usar exemplos e os exemplos viram dados reais', async () => {
    const { user, store } = setup()
    expect(screen.getByText('Nenhuma área ainda')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Usar exemplos' }))
    expect(store.getState().areas.map((a) => a.name)).toEqual(['Quarto', 'Plantas', 'Cozinha', 'Finanças'])
    expect(screen.getByText(/Exemplos adicionados/)).toBeInTheDocument()
    expect(screen.getByText('Trocar a roupa de cama')).toBeInTheDocument()
  })

  it('mostra o cumprimento e as seções do dia', () => {
    setup((s) => void s.areas.push(area('a', 'Quarto', { lastDone: null })))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^(Bom dia|Boa tarde|Boa noite)!$/)
    for (const h of ['Compromissos de hoje', 'Áreas para olhar', 'Tarefas pendentes', 'Tarefas a organizar'])
      expect(screen.getByRole('heading', { name: h })).toBeInTheDocument()
  })

  it('tem o atalho "Nova tarefa", que abre o mesmo diálogo da aba Tarefas', async () => {
    const { user, store } = setup((s) => void s.areas.push(area('a', 'Quarto')))
    await user.click(screen.getByRole('button', { name: 'Nova tarefa' }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByPlaceholderText('Ex.: Trocar a roupa de cama'), 'Regar as plantas')
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar' }))
    expect(store.getState().tasks.map((x) => x.title)).toEqual(['Regar as plantas'])
  })

  it('sem áreas que aceitem tarefas, o atalho não aparece', () => {
    setup()
    expect(screen.queryByRole('button', { name: 'Nova tarefa' })).not.toBeInTheDocument()
  })

  it('checar uma área pendente a tira da lista e permite desfazer', async () => {
    const { user, store } = setup((s) => void s.areas.push(area('a', 'Quarto', { lastDone: null })))
    expect(screen.getByText('Ainda não checada')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Checar Quarto' }))
    expect(store.getState().areas[0].routines[0].lastDone).not.toBeNull()
    expect(screen.getByText(/Quarto checada às/)).toBeInTheDocument()
    expect(screen.getByText('Tudo certo por hoje')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(store.getState().areas[0].routines[0].lastDone).toBeNull()
    expect(screen.getByText('Ainda não checada')).toBeInTheDocument()
  })

  it('tarefas Fazer/Simplificar ficam em pendentes; sem classificação vai para organizar', () => {
    setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.tasks.push(
        task('1', 'Lavar roupa', 'a', { quad: 'fazer' }),
        task('2', 'Simplificar contas', 'a', { quad: 'delegar' }),
        task('3', 'Pensar na viagem', 'a'),
        task('4', 'Planejar mudança', 'a', { quad: 'agendar' }),
        task('5', 'Cortar assinaturas', 'a', { quad: 'eliminar' }),
      )
    })
    const pend = screen.getByRole('heading', { name: 'Tarefas pendentes' }).closest('div')!.parentElement!
    expect(within(pend).getByText('Lavar roupa')).toBeInTheDocument()
    expect(within(pend).getByText('Simplificar contas')).toBeInTheDocument()
    expect(within(pend).queryByText('Pensar na viagem')).not.toBeInTheDocument()
    const org = screen.getByRole('heading', { name: 'Tarefas a organizar' }).closest('div')!.parentElement!
    expect(within(org).getByText('Pensar na viagem')).toBeInTheDocument()
    expect(within(org).getByText('Planejar mudança')).toBeInTheDocument()
    expect(within(org).getByText('Sem compromisso')).toBeInTheDocument()
    expect(within(org).getByText('Sem classificação')).toBeInTheDocument()
    // Eliminar não aparece em nenhuma lista do Bora
    expect(screen.queryByText('Cortar assinaturas')).not.toBeInTheDocument()
  })

  it('concluir tarefa remove e o "Desfazer" traz de volta', async () => {
    const { user, store } = setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.tasks.push(task('1', 'Lavar roupa', 'a', { quad: 'fazer' }))
    })
    await user.click(screen.getByRole('button', { name: 'Concluir tarefa' }))
    expect(store.getState().tasks).toEqual([])
    expect(screen.getByText('Tarefa concluída')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(store.getState().tasks.map((t) => t.title)).toEqual(['Lavar roupa'])
  })

  it('tudo em dia mostra o aviso "Tudo certo por hoje"', async () => {
    const { user } = setup((s) => {
      s.areas.push(area('a', 'Quarto'))
    })
    expect(screen.getByText('Tudo certo por hoje')).toBeInTheDocument()
    await goTo(user, 'Áreas')
    expect(screen.queryByText('Tudo certo por hoje')).not.toBeInTheDocument()
  })

  it('compromissos de hoje aparecem e podem ser concluídos', async () => {
    const e: CalEvent = {
      id: 'e1',
      title: 'Dentista',
      date: ymd(new Date()),
      allDay: false,
      start: '23:30',
      end: '',
      repeat: 'none',
      notes: '',
      createdAt: 0,
      origin: ymd(new Date()),
    }
    const { user, store } = setup((s) => void s.events.push(e))
    expect(screen.getByText('Dentista')).toBeInTheDocument()
    expect(screen.getByText('23:30')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Concluir compromisso' }))
    expect(store.getState().events).toEqual([])
    expect(screen.getByText('Compromisso concluído')).toBeInTheDocument()
  })
})

describe('Humor', () => {
  const day = (n: number) => ymd(new Date(2026, 10, n))
  /** Fixa o relógio em novembro de 2026, no dia e hora dados. */
  const at = (d: number, h: number) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, d, h))
  }
  afterEach(() => void vi.useRealTimers())
  const heading = () => screen.queryByRole('heading', { name: 'Como foi seu dia' })

  it('antes das 20h o dia de hoje ainda não é pendência', () => {
    at(26, 19)
    setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.moods = []
    })
    expect(heading()).not.toBeInTheDocument()
    expect(screen.getByText('Tudo certo por hoje')).toBeInTheDocument()
  })

  it('a partir das 20h fica pendente na Bora; um toque registra e dá para desfazer', async () => {
    at(26, 20)
    const { user, store } = setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.moods = []
    })
    expect(screen.queryByText('Tudo certo por hoje')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mais ou menos' }))
    expect(store.getState().moods).toEqual([{ date: day(26), mood: 'medio' }])
    expect(screen.getByText('Tudo certo por hoje')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(store.getState().moods).toEqual([])
    expect(heading()).toBeInTheDocument()
  })

  it('dias esquecidos continuam pendentes, do mais antigo ao mais novo', async () => {
    at(26, 9)
    const { user, store } = setup((s) => void (s.moods = [{ date: day(23), mood: 'bom' }]))
    await user.click(screen.getByRole('button', { name: 'Bom' }))
    expect(screen.getByText('Ontem')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ruim' }))
    expect(store.getState().moods.map((m) => m.date)).toEqual([day(23), day(24), day(25)])
    expect(heading()).not.toBeInTheDocument()
  })

  it('cobra no máximo os 7 dias anteriores, além de hoje', () => {
    at(26, 21)
    setup((s) => void (s.moods = [{ date: day(1), mood: 'bom' }]))
    expect(within(heading()!.parentElement!).getByText('8')).toBeInTheDocument()
  })

  it('a aba mostra o histórico do mês e não deixa trocar um dia já preenchido', async () => {
    at(26, 21)
    const { user } = setup((s) => void (s.moods = [{ date: day(26), mood: 'ruim' }]))
    await goTo(user, 'Humor')
    const picker = () => screen.queryByRole('group', { name: 'Como foi o dia' })
    expect(screen.getByRole('button', { name: '26/11: Ruim' })).toHaveTextContent('😞')
    expect(screen.getByText('😞 Ruim: 1')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '26/11: Ruim' }))
    expect(picker()).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '25/11' }))
    expect(picker()).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '10/11' }))
    expect(picker()).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '27/11' })).toBeDisabled()
  })
})

describe('Áreas', () => {
  it('cria uma área pelo diálogo e valida o nome', async () => {
    const { user, store } = setup()
    await goTo(user, 'Áreas')
    await user.click(screen.getByRole('button', { name: /Nova área/ }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Todo dia'.replace('Todo dia', 'A cada 7 dias'))).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar' }))
    expect(store.getState().areas).toHaveLength(0) // sem nome não salva
    await user.type(within(dialog).getByLabelText('Emoji da área'), '🌿x')
    await user.type(within(dialog).getByPlaceholderText('Ex.: Quarto'), 'Jardim')
    const every = within(dialog).getByRole('spinbutton')
    await user.clear(every)
    await user.type(every, '3')
    expect(within(dialog).getByText('A cada 3 dias', { selector: '.preview' })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar' }))
    const a = store.getState().areas[0]
    expect(a).toMatchObject({ name: 'Jardim', emoji: '🌿', order: 0 })
    expect(a.routines).toHaveLength(1)
    expect(a.routines[0]).toMatchObject({ name: '', period: { type: 'interval', every: 3, unit: 'days' }, lastDone: null })
    expect(screen.getByText('Jardim')).toBeInTheDocument()
  })

  it('Enter dentro do diálogo salva', async () => {
    const { user, store } = setup()
    await goTo(user, 'Áreas')
    await user.click(screen.getByRole('button', { name: /Nova área/ }))
    await user.type(screen.getByPlaceholderText('Ex.: Quarto'), 'Cozinha{Enter}')
    expect(store.getState().areas.map((a) => a.name)).toEqual(['Cozinha'])
  })

  it('periodicidade por dias da semana exige ao menos um dia', async () => {
    const { user, store } = setup()
    await goTo(user, 'Áreas')
    await user.click(screen.getByRole('button', { name: /Nova área/ }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByPlaceholderText('Ex.: Quarto'), 'Plantas')
    await user.click(within(dialog).getByRole('button', { name: 'Dias da semana' }))
    expect(within(dialog).getByText('Toda terça às 21:00')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Ter' })) // desmarca
    expect(within(dialog).getByText('Escolha os dias')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar' }))
    expect(within(dialog).getByText('Escolha pelo menos um dia da semana.')).toBeInTheDocument()
    expect(store.getState().areas).toHaveLength(0)
    await user.click(within(dialog).getByRole('button', { name: 'Qua' }))
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar' }))
    expect(store.getState().areas[0].routines[0].period).toEqual({ type: 'weekly', days: [3], time: '21:00' })
  })

  it('uma área pode ter várias rotinas, todas com nome', async () => {
    const { user, store } = setup()
    await goTo(user, 'Áreas')
    await user.click(screen.getByRole('button', { name: /Nova área/ }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByPlaceholderText('Ex.: Quarto'), 'Quarto')
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar rotina' }))
    // com mais de uma rotina, o nome de todas é obrigatório
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar' }))
    expect(store.getState().areas).toHaveLength(0)
    expect(within(dialog).getAllByText('Dê um nome à rotina.')).toHaveLength(2)
    const names = within(dialog).getAllByPlaceholderText('Ex.: Arrumação rápida')
    await user.type(names[0], 'Arrumação rápida')
    await user.type(names[1], 'Limpeza geral')
    const every = within(dialog).getAllByLabelText('Intervalo em dias')
    await user.clear(every[0])
    await user.type(every[0], '1')
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar' }))
    const [a] = store.getState().areas
    expect(a.routines.map((r) => [r.name, r.period])).toEqual([
      ['Arrumação rápida', { type: 'interval', every: 1, unit: 'days' }],
      ['Limpeza geral', { type: 'interval', every: 7, unit: 'days' }],
    ])
  })

  it('só uma rotina: o nome é opcional e usa o da área; com várias, cada uma tem sua linha na Bora', async () => {
    const { user, store } = setup((s) => {
      const q = area('q', 'Quarto', { lastDone: null })
      q.routines[0].name = 'Limpeza geral'
      q.routines.push({ ...q.routines[0], id: 'q-r2', name: 'Arrumação rápida', period: { type: 'interval', every: 1, unit: 'days' } })
      s.areas.push(q, area('c', 'Cozinha', { lastDone: null, order: 1 }))
    })
    expect(screen.getByRole('button', { name: 'Checar Quarto · Limpeza geral' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Checar Quarto · Arrumação rápida' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Checar Cozinha' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Checar Quarto · Arrumação rápida' }))
    const q = store.getState().areas[0]
    expect(q.routines[1].lastDone).not.toBeNull()
    expect(q.routines[0].lastDone).toBeNull() // a outra rotina continua pendente
    expect(screen.getByRole('button', { name: 'Checar Quarto · Limpeza geral' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Checar Quarto · Arrumação rápida' })).not.toBeInTheDocument()
  })

  it('remover uma rotina deixa a área com a restante', async () => {
    const { user, store } = setup((s) => {
      const q = area('q', 'Quarto')
      q.routines[0].name = 'Limpeza geral'
      q.routines.push({ ...q.routines[0], id: 'q-r2', name: 'Arrumação rápida' })
      s.areas.push(q)
    })
    await goTo(user, 'Áreas')
    await user.click(screen.getByRole('button', { name: 'Editar' }))
    await user.click(screen.getByRole('button', { name: 'Remover rotina 2' }))
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(store.getState().areas[0].routines.map((r) => r.id)).toEqual(['q-r'])
  })

  it('excluir pede confirmação; as tarefas ficam sem área e o desfazer devolve tudo', async () => {
    const { user, store } = setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.tasks.push(task('1', 'Lavar roupa', 'a', { quad: 'fazer' }))
    })
    await goTo(user, 'Áreas')
    await user.click(screen.getByRole('button', { name: 'Editar' }))
    await user.click(screen.getByRole('button', { name: 'Excluir' }))
    expect(store.getState().areas).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Toque de novo para excluir' }))
    expect(store.getState().areas).toHaveLength(0)
    expect(store.getState().tasks).toMatchObject([{ title: 'Lavar roupa', areaId: '' }])
    await user.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(store.getState().areas).toHaveLength(1)
    expect(store.getState().tasks[0].areaId).toBe('a')
  })

  it('não deixa desligar "Aceita tarefas" se ainda há tarefas', async () => {
    const { user, store } = setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.tasks.push(task('1', 'Lavar roupa', 'a'))
    })
    await goTo(user, 'Áreas')
    await user.click(screen.getByRole('button', { name: 'Editar' }))
    await user.click(screen.getByLabelText('Aceita tarefas'))
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(screen.getByRole('alert', { name: '' })).toBeDefined()
    expect(screen.getByText(/Essa área ainda tem 1 tarefa\./)).toBeInTheDocument()
    expect(store.getState().areas[0].acceptsTasks).toBeUndefined()
  })

  it('"Mandar pra checar" e "Mandar todas pra checar"', async () => {
    const { user, store } = setup((s) => {
      s.areas.push(area('a', 'Quarto'), area('b', 'Cozinha', { order: 1 }))
    })
    await goTo(user, 'Áreas')
    await user.click(screen.getAllByRole('button', { name: 'Mandar pra checar' })[0])
    expect(store.getState().areas.find((a) => a.id === 'a')!.routines[0].forceDue).toBeTypeOf('number')
    expect(screen.getByText('Quarto voltou para a lista Para olhar')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mandar todas pra checar' }))
    expect(store.getState().areas.every((a) => a.routines.every((r) => r.forceDue))).toBe(true)
    expect(screen.getByRole('button', { name: 'Mandar todas pra checar' })).toBeDisabled()
  })

  it('reordenar com as setas do teclado', async () => {
    const { user, store } = setup((s) => {
      s.areas.push(area('a', 'Quarto'), area('b', 'Cozinha', { order: 1 }))
    })
    await goTo(user, 'Áreas')
    const grip = screen.getByRole('button', { name: /Reordenar Quarto/ })
    grip.focus()
    await user.keyboard('{ArrowDown}')
    expect(store.getState().areas.map((a) => [a.id, a.order])).toEqual([
      ['a', 1],
      ['b', 0],
    ])
    expect(screen.getByRole('button', { name: /Reordenar Quarto/ })).toHaveFocus()
  })
})

describe('Tarefas', () => {
  it('cria tarefa na área e classifica em Agendar abrindo a ligação com compromisso', async () => {
    const { user, store } = setup((s) => void s.areas.push(area('a', 'Quarto')))
    await goTo(user, 'Tarefas')
    await user.click(screen.getByRole('button', { name: /Nova tarefa/ }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Tarefa'), 'Organizar armário')
    await user.selectOptions(within(dialog).getByLabelText('Matriz de priorização'), 'agendar')
    expect(within(dialog).getByText('Obrigatório em Agendar: ligue a um compromisso.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar' }))
    expect(store.getState().tasks[0]).toMatchObject({ title: 'Organizar armário', areaId: 'a', quad: 'agendar' })
    // abre "Agendar tarefa"
    expect(screen.getByRole('heading', { name: 'Agendar tarefa' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(screen.getByText('Sem compromisso')).toBeInTheDocument()
  })

  it('"+ Criar novo compromisso" cria o evento já ligado à tarefa', async () => {
    const { user, store } = setup((s) => void s.areas.push(area('a', 'Quarto')))
    await goTo(user, 'Tarefas')
    await user.click(screen.getByRole('button', { name: /Nova tarefa/ }))
    await user.type(screen.getByLabelText('Tarefa'), 'Ligar pro dentista')
    await user.selectOptions(screen.getByLabelText('Compromisso no calendário'), '__new')
    await user.click(screen.getByRole('button', { name: 'Adicionar' }))
    expect(screen.getByRole('heading', { name: 'Novo compromisso' })).toBeInTheDocument()
    expect(screen.getByLabelText('Compromisso')).toHaveValue('Ligar pro dentista')
    await user.click(screen.getByRole('button', { name: 'Adicionar' }))
    const s = store.getState()
    expect(s.events).toHaveLength(1)
    expect(s.tasks[0].eventId).toBe(s.events[0].id)
  })

  it('matriz: tocar na tarefa abre a edição, onde se muda o quadrante', async () => {
    const { user, store } = setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.tasks.push(task('1', 'Lavar roupa', 'a'))
    })
    await goTo(user, 'Tarefas')
    await user.click(screen.getByRole('button', { name: 'Matriz de priorização' }))
    expect(localStorage.getItem('cantinho-tview')).toBe('matriz')
    await user.click(screen.getByRole('button', { name: 'Lavar roupa' }))
    expect(screen.getByRole('heading', { name: 'Editar tarefa' })).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Matriz de priorização'), 'fazer')
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(store.getState().tasks[0].quad).toBe('fazer')
    const q1 = document.querySelector('.quad.q-fazer') as HTMLElement
    expect(within(q1).getByText('Lavar roupa')).toBeInTheDocument()
    await user.click(within(q1).getByRole('button', { name: 'Lavar roupa' }))
    await user.selectOptions(screen.getByLabelText('Matriz de priorização'), '')
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(store.getState().tasks[0].quad).toBe('')
  })

  it('arrastar da bandeja para um quadrante classifica a tarefa', () => {
    const { store } = setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.tasks.push(task('1', 'Lavar roupa', 'a'))
    })
    localStorage.setItem('cantinho-tview', 'matriz')
    act(() => screen.getByRole('tab', { name: 'Tarefas' }).click())
    act(() => screen.getByRole('button', { name: 'Matriz de priorização' }).click())
    const card = screen.getByRole('button', { name: 'Lavar roupa' }).closest('.qcard')!
    const target = document.querySelector('.quad.q-eliminar')!
    const dt = { effectAllowed: '', setData: vi.fn() }
    const fire = (el: Element, type: string) => {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(ev, { dataTransfer: dt })
      act(() => void el.dispatchEvent(ev))
    }
    fire(card, 'dragstart')
    fire(target, 'dragover')
    expect(target).toHaveClass('drop')
    fire(target, 'drop')
    expect(store.getState().tasks[0].quad).toBe('eliminar')
  })

  it('sem áreas que aceitam tarefas, explica e leva para Áreas', async () => {
    const { user } = setup((s) => void s.areas.push(area('a', 'Quarto', { acceptsTasks: false })))
    await goTo(user, 'Tarefas')
    expect(screen.getByText('Nenhuma área aceita tarefas')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ir para Áreas' }))
    expect(screen.getByRole('heading', { name: 'Áreas' })).toBeInTheDocument()
  })

  it('arrastar um cartão para outra coluna muda a área da tarefa', () => {
    const { store } = setup((s) => {
      s.areas.push(area('a', 'Quarto'), area('b', 'Cozinha', { order: 1 }))
      s.tasks.push(task('1', 'Lavar roupa', 'a'))
    })
    act(() => screen.getByRole('tab', { name: 'Tarefas' }).click())
    const card = document.querySelector('[data-task="1"]')!
    const col = document.querySelector('[data-col="b"]')!
    const dt = { effectAllowed: '', setData: vi.fn() }
    const fire = (el: Element, type: string) => {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(ev, { dataTransfer: dt })
      act(() => void el.dispatchEvent(ev))
    }
    fire(card, 'dragstart')
    fire(col, 'dragover')
    expect(col).toHaveClass('drop')
    fire(col, 'drop')
    expect(store.getState().tasks[0].areaId).toBe('b')
  })
})

describe('Tarefas sem área', () => {
  const orphanSeed = (s: AppState) => {
    s.areas.push(area('a', 'Quarto'))
    s.tasks.push(
      task('1', 'Tarefa solta', '', { quad: 'fazer' }),
      task('2', 'Outra solta', '', {}),
      task('3', 'Com área', 'a', { quad: 'fazer' }),
    )
  }

  it('aparecem no Bora (pendentes e a organizar)', () => {
    setup(orphanSeed)
    expect(screen.getByText('Tarefa solta')).toBeInTheDocument()
    expect(screen.getByText('Outra solta')).toBeInTheDocument()
    const pend = screen.getByRole('heading', { name: 'Tarefas pendentes' }).closest('div')!.parentElement!
    expect(within(pend).getByText('Com área')).toBeInTheDocument()
    expect(within(pend).getByText('Tarefa solta')).toBeInTheDocument()
  })

  it('ficam numa coluna "Sem área" e podem ser arrastadas para uma área', () => {
    const { store } = setup(orphanSeed)
    act(() => screen.getByRole('tab', { name: 'Tarefas' }).click())
    const col = document.querySelector('[data-col=""]') as HTMLElement
    expect(within(col).getByText('Sem área')).toBeInTheDocument()
    expect(within(col).getByText('Tarefa solta')).toBeInTheDocument()
    const card = document.querySelector('[data-task="1"]')!
    const target = document.querySelector('[data-col="a"]')!
    const dt = { effectAllowed: '', setData: vi.fn() }
    const fire = (el: Element, type: string) => {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(ev, { dataTransfer: dt })
      act(() => void el.dispatchEvent(ev))
    }
    fire(card, 'dragstart')
    fire(target, 'dragover')
    fire(target, 'drop')
    expect(store.getState().tasks.find((t) => t.id === '1')!.areaId).toBe('a')
  })

  it('a coluna "Sem área" some quando não há tarefas soltas', async () => {
    const { user } = setup((s) => void s.areas.push(area('a', 'Quarto')))
    await goTo(user, 'Tarefas')
    expect(document.querySelector('[data-col=""]')).toBeNull()
  })

  it('aparecem na matriz como "Sem área"', async () => {
    const { user } = setup(orphanSeed)
    await goTo(user, 'Tarefas')
    await user.click(screen.getByRole('button', { name: 'Matriz de priorização' }))
    const card = screen.getByRole('button', { name: 'Tarefa solta' }).closest('.qcard') as HTMLElement
    expect(within(card).getByText('Sem área')).toBeInTheDocument()
  })

  it('o diálogo permite tirar a tarefa da área e escolher outra de novo', async () => {
    const { user, store } = setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.tasks.push(task('3', 'Com área', 'a', { quad: 'fazer' }))
    })
    await goTo(user, 'Tarefas')
    await user.click(screen.getByRole('button', { name: 'Com área' }))
    await user.selectOptions(screen.getByLabelText('Área'), '')
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(store.getState().tasks[0].areaId).toBe('')
    await user.click(screen.getByRole('button', { name: 'Com área' }))
    await user.selectOptions(screen.getByLabelText('Área'), 'a')
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(store.getState().tasks[0].areaId).toBe('a')
  })
})

describe('Calendário', () => {
  it('cria compromisso, valida campos e mostra na lista do dia', async () => {
    const { user, store } = setup()
    await goTo(user, 'Calendário')
    const today = new Date()
    expect(screen.getByText('Nenhum compromisso neste dia.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Novo compromisso$/ }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar' }))
    expect(within(dialog).getByText('Dê um nome ao compromisso.')).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Compromisso'), 'Reunião')
    const end = within(dialog).getByLabelText('Fim (opcional)')
    await user.clear(end)
    await user.type(end, '08:00')
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar' }))
    expect(within(dialog).getByText('O fim precisa ser depois do início.')).toBeInTheDocument()
    await user.clear(end)
    await user.type(end, '10:30')
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar' }))
    expect(store.getState().events[0]).toMatchObject({
      title: 'Reunião',
      date: ymd(today),
      start: '09:00',
      end: '10:30',
      repeat: 'none',
      allDay: false,
    })
    const side = document.querySelector('.cal-side') as HTMLElement
    expect(within(side).getByText('Reunião')).toBeInTheDocument()
    expect(within(side).getByText('Hoje')).toBeInTheDocument()
  })

  it('dia inteiro dispensa horário', async () => {
    const { user, store } = setup()
    await goTo(user, 'Calendário')
    await user.click(screen.getByRole('button', { name: /^Novo compromisso$/ }))
    await user.type(screen.getByLabelText('Compromisso'), 'Feriado')
    await user.click(screen.getByLabelText('Dia inteiro'))
    await user.click(screen.getByRole('button', { name: 'Adicionar' }))
    expect(store.getState().events[0]).toMatchObject({ allDay: true, start: '', end: '' })
  })

  it('alterna entre mês e semana e lembra a escolha', async () => {
    const { user } = setup()
    await goTo(user, 'Calendário')
    expect(document.querySelector('.cal')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Semana' }))
    expect(document.querySelectorAll('.wk-day')).toHaveLength(7)
    expect(localStorage.getItem('cantinho-calview')).toBe('semana')
    expect(screen.getByRole('button', { name: 'Próxima semana' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mês' }))
    expect(screen.getByRole('button', { name: 'Próximo mês' })).toBeInTheDocument()
  })

  it('navegar de mês muda o título', async () => {
    const { user } = setup()
    await goTo(user, 'Calendário')
    const title = () => document.querySelector('.cal-title')!.textContent
    const first = title()
    await user.click(screen.getByRole('button', { name: 'Próximo mês' }))
    expect(title()).not.toBe(first)
    await user.click(screen.getByRole('button', { name: 'Hoje' }))
    expect(title()).toBe(first)
  })

  it('dias passados não aceitam compromisso', async () => {
    const { user } = setup()
    await goTo(user, 'Calendário')
    await user.click(screen.getByRole('button', { name: 'Semana' }))
    const past = document.querySelector('.wk-day.past')
    if (past) expect(within(past as HTMLElement).queryByRole('button')).not.toBeInTheDocument()
  })

  it('semanal: concluir um dia só marca aquele dia', async () => {
    const tk = ymd(new Date())
    const e: CalEvent = {
      id: 'e1', title: 'Yoga', date: tk, allDay: false, start: '19:00', end: '', repeat: 'weekly', notes: '', createdAt: 0, origin: tk,
    }
    const { user, store } = setup((s) => void s.events.push(e))
    await goTo(user, 'Calendário')
    const side = document.querySelector('.cal-side') as HTMLElement
    await user.click(within(side).getByRole('button', { name: 'Concluir compromisso' }))
    expect(store.getState().events[0].doneDates).toEqual([tk])
    expect(screen.getByText('Compromisso concluído')).toBeInTheDocument()
  })
})

describe('Aparência', () => {
  it('o botão abre as preferências; escolher tema e contadores aplica na hora', async () => {
    localStorage.removeItem('cantinho-theme')
    localStorage.removeItem('cantinho-counts')
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Aparência' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByLabelText(/Automático/)).toBeChecked()
    await user.click(within(dialog).getByLabelText(/Escuro/))
    expect(document.documentElement.getAttribute('data-theme')).toBe('escuro')
    const counts = within(dialog).getByLabelText(/Mostrar o número de itens/)
    expect(counts).not.toBeChecked()
    await user.click(counts)
    expect(document.body.classList.contains('hide-counts')).toBe(false)
    await user.click(within(dialog).getByRole('button', { name: 'Pronto' }))
    document.documentElement.removeAttribute('data-theme')
    localStorage.removeItem('cantinho-theme')
    localStorage.removeItem('cantinho-counts')
  })
})

describe('Notas', () => {
  it('sem notas mostra o convite; criar abre o editor e guarda título e texto', async () => {
    const { user, store } = setup()
    await goTo(user, 'Notas')
    expect(screen.getByText('Nenhuma nota ainda')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Nova nota/ }))
    expect(store.getState().notes).toHaveLength(1)
    await user.type(screen.getByLabelText('Título da nota'), 'Ideias')
    await user.type(screen.getByLabelText('Texto da nota'), 'primeira linha{Enter}segunda linha')
    await user.tab() // sair do campo guarda na hora
    const [n] = store.getState().notes
    expect(n).toMatchObject({ title: 'Ideias', body: 'primeira linha\nsegunda linha' })
    expect(screen.getByRole('button', { name: /Ideias/ })).toBeInTheDocument()
  })

  it('colar uma foto no meio do texto a coloca na posição do cursor', async () => {
    const { user, store } = setup((s) => {
      s.notes.push({ id: 'n1', title: 'Viagem', body: 'antes depois', createdAt: 1, updatedAt: 1 })
    })
    await goTo(user, 'Notas')
    await user.click(screen.getByRole('button', { name: /Viagem/ }))
    const box = screen.getByLabelText('Texto da nota') as HTMLTextAreaElement
    box.focus()
    box.setSelectionRange(6, 6)
    const file = new File([new Uint8Array([1, 2, 3])], 'foto.png', { type: 'image/png' })
    await act(async () => {
      fireEvent.paste(box, { clipboardData: { files: [file], getData: () => '' } })
    })
    expect(await screen.findByAltText('Foto da nota')).toHaveAttribute('src', '/api/images/img-1')
    expect(store.getState().notes[0].body).toBe('antes \n[[img:img-1]]\ndepois')
    expect(screen.getByLabelText('Texto da nota')).toHaveValue('antes ')
    expect(screen.getByLabelText('Continuação do texto da nota')).toHaveValue('depois')
    // remover a foto junta o texto de volta
    await user.click(screen.getByRole('button', { name: 'Remover foto' }))
    expect(store.getState().notes[0].body).toBe('antes \ndepois')
    expect(screen.queryByAltText('Foto da nota')).not.toBeInTheDocument()
  })

  it('busca filtra por título e texto; excluir tem desfazer', async () => {
    const { user, store } = setup((s) => {
      s.notes.push(
        { id: 'n1', title: 'Receitas', body: 'bolo de cenoura', createdAt: 1, updatedAt: 3 },
        { id: 'n2', title: 'Viagem', body: 'passagens', createdAt: 2, updatedAt: 2 },
      )
    })
    await goTo(user, 'Notas')
    expect(screen.getAllByRole('button', { name: /Receitas|Viagem/ })).toHaveLength(2)
    await user.type(screen.getByLabelText('Buscar nas notas'), 'cenoura')
    expect(screen.getByRole('button', { name: /Receitas/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Viagem/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Receitas/ }))
    expect(screen.getByLabelText('Texto da nota')).toHaveValue('bolo de cenoura')
    await user.click(screen.getByRole('button', { name: 'Excluir' }))
    expect(store.getState().notes.map((n) => n.id)).toEqual(['n2'])
    await user.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(store.getState().notes.map((n) => n.id).sort()).toEqual(['n1', 'n2'])
  })
})

describe('Coisinhas', () => {
  it('adiciona item pelo Enter, conclui e desfaz', async () => {
    const { user, store } = setup()
    await goTo(user, 'Coisinhas')
    const input = document.querySelector('.list-card.active input') as HTMLInputElement
    await user.type(input, 'Leite{Enter}')
    expect(store.getState().lists.indicacoes.map((i) => i.title)).toEqual(['Leite'])
    expect(input).toHaveValue('')
    await user.click(screen.getByRole('button', { name: 'Concluir item' }))
    expect(store.getState().lists.indicacoes).toEqual([])
    expect(screen.getByText('Indicação concluída')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(store.getState().lists.indicacoes).toHaveLength(1)
  })

  it('troca de lista e edita uma indicação com emoji e nota', async () => {
    const { user, store } = setup((s) => void s.lists.indicacoes.push({ id: 'i', title: 'Parasita', createdAt: 1 }))
    await goTo(user, 'Coisinhas')
    await user.click(screen.getByRole('button', { name: 'Indicações' }))
    await user.click(screen.getByRole('button', { name: 'Parasita' }))
    await user.selectOptions(screen.getByLabelText('Emoji'), 'filme')
    await user.type(screen.getByLabelText('Notas'), 'Netflix')
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(store.getState().lists.indicacoes[0]).toMatchObject({ kind: 'filme', note: 'Netflix' })
    expect(screen.getByLabelText('Filme')).toHaveTextContent('🎬')
  })

  it('colar várias células do Excel adiciona um item por célula, com desfazer', async () => {
    const { user, store } = setup()
    await goTo(user, 'Coisinhas')
    const input = document.querySelector('.list-card.active input') as HTMLInputElement
    input.focus()
    await user.paste('Leite\r\n  Pão \r\n\r\nCafé\tAçúcar\r\n')
    expect(store.getState().lists.indicacoes.map((i) => i.title)).toEqual(['Leite', 'Pão', 'Café', 'Açúcar'])
    expect(input).toHaveValue('')
    expect(screen.getByText('4 itens adicionados')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(store.getState().lists.indicacoes).toEqual([])
  })

  it('colar um texto de uma linha só segue o fluxo normal', async () => {
    const { user, store } = setup()
    await goTo(user, 'Coisinhas')
    const input = document.querySelector('.list-card.active input') as HTMLInputElement
    input.focus()
    await user.paste('Só um item')
    expect(input).toHaveValue('Só um item')
    expect(store.getState().lists.indicacoes).toEqual([])
  })

  it('item vazio não é adicionado', async () => {
    const { user, store } = setup()
    await goTo(user, 'Coisinhas')
    await user.click(screen.getAllByRole('button', { name: 'Adicionar à lista' })[0])
    expect(store.getState().lists.indicacoes).toEqual([])
  })

  it('tem a lista de Compras', async () => {
    const { user, store } = setup()
    await goTo(user, 'Coisinhas')
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Indicações',
      'Hobbies para testar',
      'Compras',
    ])
    await user.click(screen.getByRole('button', { name: 'Compras' }))
    const input = document.querySelector('.list-card.active input') as HTMLInputElement
    await user.type(input, 'Leite{Enter}')
    expect(store.getState().lists.compras.map((i) => i.title)).toEqual(['Leite'])
  })
})

describe('Compras: prioridades', () => {
  const seed = (s: AppState) =>
    void s.lists.compras.push(
      { id: 'a', title: 'Leite', createdAt: 1 },
      { id: 'b', title: 'Sabão', createdAt: 2, priority: true },
    )
  const zone = (name: string) => screen.getByRole('group', { name })
  const grip = (title: string) => screen.getByRole('button', { name: new RegExp(`^Mover ${title}\\.`) })
  const drag = (title: string, to: Element | null, finish: 'pointerUp' | 'pointerCancel' = 'pointerUp') => {
    document.elementsFromPoint = () => (to ? [to] : [])
    fireEvent.pointerDown(grip(title), { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10 })
    fireEvent.pointerMove(document, { pointerId: 1, clientX: 10, clientY: 200 })
    fireEvent[finish](document, { pointerId: 1 })
  }

  it('separa os itens em prioritários e não prioritários', async () => {
    const { user } = setup(seed)
    await goTo(user, 'Coisinhas')
    expect(within(zone('Prioritários')).getByText('Sabão')).toBeInTheDocument()
    expect(within(zone('Não prioritários')).getByText('Leite')).toBeInTheDocument()
  })

  it('arrastar muda o item de grupo, nos dois sentidos', async () => {
    const { user, store } = setup(seed)
    await goTo(user, 'Coisinhas')
    drag('Leite', zone('Prioritários'))
    expect(store.getState().lists.compras[0].priority).toBe(true)
    expect(within(zone('Prioritários')).getByText('Leite')).toBeInTheDocument()
    drag('Leite', zone('Não prioritários'))
    expect(store.getState().lists.compras[0]).not.toHaveProperty('priority')
  })

  it('soltar fora dos grupos ou ter o toque cancelado não muda nada', async () => {
    const { user, store } = setup(seed)
    await goTo(user, 'Coisinhas')
    drag('Leite', null)
    drag('Leite', zone('Prioritários'), 'pointerCancel')
    expect(store.getState().lists.compras[0]).not.toHaveProperty('priority')
  })

  it('pelo teclado, as setas movem entre os grupos', async () => {
    const { user, store } = setup(seed)
    await goTo(user, 'Coisinhas')
    grip('Leite').focus()
    await user.keyboard('{ArrowUp}')
    expect(store.getState().lists.compras[0].priority).toBe(true)
    expect(grip('Leite')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(store.getState().lists.compras[0]).not.toHaveProperty('priority')
  })

  it('item novo entra como não prioritário; as outras listas não têm grupos', async () => {
    const { user, store } = setup(seed)
    await goTo(user, 'Coisinhas')
    await user.type(screen.getAllByRole('textbox')[2], 'Pão{Enter}')
    expect(store.getState().lists.compras[2]).not.toHaveProperty('priority')
    expect(within(zone('Não prioritários')).getByText('Pão')).toBeInTheDocument()
    expect(screen.getAllByRole('group')).toHaveLength(2)
  })
})

describe('Bora: novas pendências', () => {
  const day = (n: number) => ymd(new Date(Date.now() + n * DAY))

  it('repriorizar: aparece todo dia até marcar, e volta no dia seguinte', async () => {
    const { user, store } = setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.tasks.push(task('t', 'Algo', 'a', { quad: 'fazer' }))
    })
    expect(screen.getByRole('heading', { name: 'Repriorizar tarefas' })).toBeInTheDocument()
    expect(screen.getByText('Revisar a matriz de priorização')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Checar repriorização' }))
    expect(store.getState().reprioDate).toBe(ymd(new Date()))
    expect(screen.getByText('Tarefas repriorizadas hoje.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(screen.getByText('Revisar a matriz de priorização')).toBeInTheDocument()
  })

  it('repriorizar: o atalho abre a matriz', async () => {
    const { user } = setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.tasks.push(task('t', 'Algo', 'a', { quad: 'fazer' }))
    })
    await user.click(screen.getByRole('button', { name: 'Abrir matriz' }))
    expect(document.querySelector('.mx')).toBeInTheDocument()
  })

  it('sem tarefas não há o que repriorizar', () => {
    setup((s) => void s.areas.push(area('a', 'Quarto', { lastDone: null })))
    expect(screen.getByText('Nenhuma tarefa para repriorizar.')).toBeInTheDocument()
  })

  it('tarefa com prazo próximo vai para Tarefas pendentes, mesmo em Eliminar', () => {
    setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.tasks.push(
        task('t1', 'Eliminar com prazo', 'a', { quad: 'eliminar', due: day(2) }),
        task('t2', 'Eliminar sem prazo', 'a', { quad: 'eliminar' }),
        task('t3', 'Sem classe e atrasada', 'a', { due: day(-3) }),
      )
    })
    expect(screen.getByText('Eliminar com prazo')).toBeInTheDocument()
    expect(screen.getByText('Sem classe e atrasada')).toBeInTheDocument()
    expect(screen.queryByText('Eliminar sem prazo')).not.toBeInTheDocument()
    expect(screen.getByText('Nada para organizar.')).toBeInTheDocument()
  })

  it('prazo vencido ou de hoje mostra o mesmo alerta; amanhã não', async () => {
    const { user } = setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.tasks.push(
        task('t1', 'Atrasada', 'a', { quad: 'fazer', due: day(-1) }),
        task('t2', 'Hoje', 'a', { quad: 'fazer', due: day(0) }),
        task('t3', 'Amanhã', 'a', { quad: 'fazer', due: day(1) }),
      )
    })
    expect(screen.getAllByText(/Atrasada ·/)).toHaveLength(1)
    expect(screen.getAllByText('Vence hoje')).toHaveLength(1)
    await goTo(user, 'Tarefas')
    expect(screen.getAllByText(/Atrasada ·/)).toHaveLength(1)
    expect(screen.getAllByText('Vence hoje')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Matriz de priorização' }))
    expect(screen.getAllByText(/Atrasada ·/)).toHaveLength(1)
    expect(screen.getAllByText('Vence hoje')).toHaveLength(1)
  })

  it('compromisso de hoje mostra as tarefas ligadas', () => {
    const tkey = ymd(new Date())
    setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.events.push({
        id: 'e1', title: 'Dentista', date: tkey, allDay: false, start: '15:00', end: '', repeat: 'none', notes: '', createdAt: 0, origin: tkey,
      })
      s.tasks.push(task('t', 'Levar exames', 'a', { quad: 'agendar', eventId: 'e1', due: tkey }))
    })
    expect(screen.getAllByText('Levar exames').length).toBeGreaterThan(0)
    expect(document.querySelector('.linked-title')).toHaveTextContent('Levar exames')
    expect(screen.getAllByText('Vence hoje').length).toBeGreaterThan(0)
  })

  it('cada card de área a checar traz o aviso para checar as tarefas', async () => {
    const { user } = setup((s) => {
      s.areas.push(area('a', 'Quarto', { lastDone: null }), area('b', 'Sem tarefas', { lastDone: null, acceptsTasks: false, order: 1 }))
      s.tasks.push(task('t', 'Algo', 'a', { quad: 'fazer' }))
    })
    const links = screen.getAllByRole('button', { name: /Checar suas tarefas/ })
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveTextContent('Checar suas tarefas (1)')
    await user.click(links[0])
    expect(screen.getByRole('heading', { name: 'Tarefas' })).toBeInTheDocument()
  })

  it('compromissos perdidos aparecem na Bora até confirmar a exclusão', async () => {
    const { user, store } = setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.missed.push({
        id: 'e1:2026-01-02', eventId: 'e1', title: 'Consulta', date: '2026-01-02', allDay: true, start: '', end: '', repeat: 'none', notes: '', taskIds: [],
      })
    })
    expect(screen.getByRole('heading', { name: 'Compromissos que ficaram pra trás' })).toBeInTheDocument()
    expect(screen.getByText('Consulta')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirmar exclusão de Consulta' }))
    expect(store.getState().missed).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(store.getState().missed).toHaveLength(1)
  })

  it('"Tudo certo" não aparece com pendência de repriorizar ou compromisso perdido', () => {
    setup((s) => {
      s.areas.push(area('a', 'Quarto'))
      s.tasks.push(task('t', 'Algo', 'a', { quad: 'eliminar' }))
    })
    expect(screen.queryByText('Tudo certo por hoje')).not.toBeInTheDocument()
  })
})

describe('Sincronização', () => {
  it('as mudanças vão para a conta pela API depois de conectar', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { user, api } = setup()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50)
      })
      await goTo(user, 'Áreas')
      await user.click(screen.getByRole('button', { name: /Nova área/ }))
      await user.type(screen.getByPlaceholderText('Ex.: Quarto'), 'Quarto{Enter}')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(700)
      })
      expect(api.save).toHaveBeenCalled()
      const sent = vi.mocked(api.save).mock.calls.at(-1)![0]
      expect(sent.areas[0].name).toBe('Quarto')
    } finally {
      vi.useRealTimers()
    }
  })
})
