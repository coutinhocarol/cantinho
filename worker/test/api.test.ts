import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestDb, loggedIn, makeClient, sampleState } from './helpers'
import type { Client, TestDb } from './helpers'

let db: TestDb
let client: Client
beforeAll(async () => {
  db = await createTestDb()
})
afterAll(() => db.drop())
beforeEach(async () => {
  await db.run((t) => t`truncate users cascade`)
  client = await loggedIn(db)
})

const count = (table: string) =>
  db.run((t) => t.unsafe(`select count(*)::int as n from ${table}`)).then((r) => r[0].n as number)

describe('saúde', () => {
  it('health e health/db', async () => {
    const c = makeClient(db)
    expect((await c.get('/api/health')).body).toEqual({ status: 'ok' })
    expect((await c.get('/api/health/db')).status).toBe(200)
  })
  it('rota inexistente devolve 404 em JSON', async () => {
    expect((await makeClient(db).get('/api/nada')).status).toBe(404)
  })
})

describe('/api/state', () => {
  it('sem estado salvo responde 204', async () => {
    expect((await client.get('/api/state')).status).toBe(204)
  })

  it('PUT e depois GET devolvem o mesmo estado', async () => {
    const res = await client.put('/api/state', sampleState())
    expect(res.status).toBe(200)
    expect(res.body.updatedAt).toBeTruthy()
    const saved = (await client.get('/api/state')).body

    const [a1, a2] = saved.areas
    const [r1, r2] = a1.routines
    expect(a1.routines.map((r: any) => [r.id, r.name])).toEqual([['r1', 'Limpeza geral'], ['r2', 'Arrumação rápida']])
    expect(r1.period).toEqual({ type: 'interval', every: 7, unit: 'days' })
    expect(r1.history).toEqual([1729300000000, 1729200000000]) // mais recente primeiro
    expect([r1.lastDone, r1.forceDue, a1.emoji]).toEqual([1729300000000, 1729300001234, '🛏️'])
    expect([r2.period, r2.lastDone, r2.history]).toEqual([{ type: 'interval', every: 1, unit: 'days' }, null, []])
    expect(a2.routines[0].period).toEqual({ type: 'weekly', days: [2, 5], time: '21:00' })
    expect([a2.routines[0].lastDone, a2.acceptsTasks]).toEqual([null, false])
    expect(saved.areas.map((a: any) => a.order)).toEqual([0, 1])

    const [t1, t2] = saved.tasks
    expect([t1.order, t1.due, t1.eventId, t1.notes]).toEqual([2, '2026-10-25', 'e1', 'lençol azul'])
    expect([t2.order, t2.due, 'eventId' in t2]).toEqual([0, '', false])

    const [e1, e2] = saved.events
    expect([e1.start, e1.end, e1.repeat]).toEqual(['19:00', '20:00', 'weekly'])
    expect(e1.doneDates).toEqual(['2026-10-27', '2026-11-03'])
    expect([e2.allDay, e2.start, e2.end, e2.notes]).toEqual([true, '', '', 'sem trabalho'])

    expect(saved.notes).toEqual(sampleState().notes)
    expect(saved.lists.hobbies[0].title).toBe('Cerâmica')
    expect(saved.missed).toEqual(sampleState().missed)
    expect(saved).not.toHaveProperty('reprioDate')
    expect(saved.lists.indicacoes[0]).toMatchObject({ id: 'i1', title: 'Parasita', kind: 'filme', note: 'Netflix' })
  })

  it('os dados ficam em tabelas relacionais', async () => {
    await client.put('/api/state', sampleState())
    expect(await count('areas')).toBe(2)
    expect(await count('tasks')).toBe(2)
    expect(await count('events')).toBe(2)
    expect(await count('area_checks')).toBe(2)
    expect(await count('event_done_dates')).toBe(2)
    expect(await count('list_items')).toBe(2)
    const [t] = await db.run((t) => t`select area_id, event_id from tasks where id = 't1'`)
    expect(t).toEqual({ area_id: 'a1', event_id: 'e1' })
  })

  it('linhas antigas da lista de compras voltam a ser lidas e preservadas', async () => {
    await client.put('/api/state', sampleState())
    await db.run(
      (t) => t`insert into list_items (user_id, id, list_name, title) select user_id, 'velho', 'compras', 'Leite' from list_items limit 1`,
    )
    const saved = (await client.get('/api/state')).body
    expect(saved.lists.compras.map((i: any) => i.title)).toEqual(['Leite'])
    expect(saved.lists.hobbies).toHaveLength(1)
    await client.put('/api/state', saved)
    expect(await count('list_items')).toBe(3)
  })

  it('guarda a prioridade dos itens das compras', async () => {
    const compras = [
      { id: 'c1', title: 'Leite', createdAt: 1729000000003 },
      { id: 'c2', title: 'Sabão', priority: true, createdAt: 1729000000004 },
    ]
    const s = sampleState()
    await client.put('/api/state', { ...s, lists: { ...s.lists, compras } })
    expect((await client.get('/api/state')).body.lists.compras).toEqual(compras)
    const moved = [{ ...compras[0], priority: true }, { id: 'c2', title: 'Sabão', createdAt: 1729000000004 }]
    await client.put('/api/state', { ...s, lists: { ...s.lists, compras: moved } })
    expect((await client.get('/api/state')).body.lists.compras).toEqual(moved)
  })

  it('salvar duas vezes dá o mesmo resultado', async () => {
    await client.put('/api/state', sampleState())
    const first = (await client.get('/api/state')).body
    await client.put('/api/state', first)
    expect((await client.get('/api/state')).body).toEqual(first)
  })

  it('remove o que deixou de existir', async () => {
    await client.put('/api/state', sampleState())
    const s = sampleState()
    s.tasks = [s.tasks[1]]
    s.events = [s.events[1]]
    s.lists.hobbies = []
    s.notes = []
    s.missed = []
    s.areas[0].routines[0].history = [1729300000000]
    expect((await client.put('/api/state', s)).status).toBe(200)
    const saved = (await client.get('/api/state')).body
    expect(saved.tasks.map((t: any) => t.id)).toEqual(['t2'])
    expect(saved.events.map((e: any) => e.id)).toEqual(['e2'])
    expect(saved.lists.hobbies).toEqual([])
    expect(saved.notes).toEqual([])
    expect(saved.missed).toEqual([])
    expect(saved.areas[0].routines[0].history).toEqual([1729300000000])
    expect(await count('event_done_dates')).toBe(0)
  })

  it('cada gravação soma 1 na versão; GET devolve a versão e proíbe cache', async () => {
    const first = await client.get('/api/state')
    expect([first.status, first.headers.get('X-State-Rev')]).toEqual([204, '0'])
    expect((await client.put('/api/state', sampleState())).body.rev).toBe(1)
    expect((await client.put('/api/state', sampleState())).body.rev).toBe(2)
    const res = await client.get('/api/state')
    expect([res.headers.get('X-State-Rev'), res.headers.get('Cache-Control')]).toEqual(['2', 'no-store'])
  })

  it('gravar a partir de uma versão antiga é recusado e não apaga nada', async () => {
    await client.put('/api/state', sampleState())
    const stale = client.rev
    const s = sampleState()
    s.tasks = []
    expect((await client.put('/api/state', s)).status).toBe(200) // outro aparelho salvou
    client.rev = stale // este aparelho ainda está na versão antiga
    const later = sampleState()
    later.tasks = []
    later.notes = []
    const res = await client.put('/api/state', later)
    expect([res.status, res.body.code]).toEqual([409, 'conflict'])
    expect(res.headers.get('X-State-Rev')).toBe(String(stale + 1))
    expect((await client.get('/api/state')).body.notes).toEqual(sampleState().notes)
  })

  it('sem a versão (app antigo aberto) não grava', async () => {
    await client.put('/api/state', sampleState())
    const res = await client.request('PUT', '/api/state', sampleState(), { 'If-Match': '' })
    expect([res.status, res.body.code]).toEqual([409, 'stale'])
  })

  it('apagar a área mantém as tarefas, sem área', async () => {
    await client.put('/api/state', sampleState())
    const s = sampleState()
    s.areas = [s.areas[1]]
    for (const t of s.tasks) (t as any).areaId = null // o app solta as tarefas da área excluída
    expect((await client.put('/api/state', s)).status).toBe(200)
    const saved = (await client.get('/api/state')).body
    expect(saved.tasks.map((t: any) => [t.id, t.areaId])).toEqual([
      ['t1', ''],
      ['t2', ''],
    ])
    expect(await count('area_checks')).toBe(0)
  })

  it('o próprio banco zera a área da tarefa (ON DELETE SET NULL)', async () => {
    await client.put('/api/state', sampleState())
    await db.run((t) => t`delete from areas where id = 'a1'`)
    const rows = await db.run((t) => t`select area_id, user_id from tasks`)
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.area_id === null && r.user_id)).toBe(true)
  })

  it('tarefa sem área faz ida e volta', async () => {
    const s = sampleState()
    s.tasks[1].areaId = ''
    expect((await client.put('/api/state', s)).status).toBe(200)
    const t2 = (await client.get('/api/state')).body.tasks[1]
    expect([t2.areaId, t2.title]).toEqual(['', 'Sem ordem definida'])
  })

  it('remover um compromisso desliga as tarefas dele', async () => {
    await client.put('/api/state', sampleState())
    const s = sampleState()
    s.events = [s.events[1]]
    await client.put('/api/state', s)
    const t1 = (await client.get('/api/state')).body.tasks.find((t: any) => t.id === 't1')
    expect('eventId' in t1).toBe(false)
  })

  it('reordenar e editar áreas', async () => {
    await client.put('/api/state', sampleState())
    const s = sampleState()
    // como o app faz ao arrastar: só o campo `order` muda, a lista continua na mesma posição
    s.areas[0].order = 1
    s.areas[1].order = 0
    s.areas[0].name = 'Quarto de hóspedes'
    s.areas[0].routines[0].period = { type: 'interval', every: 3, unit: 'days' } as any
    await client.put('/api/state', s)
    const areas = (await client.get('/api/state')).body.areas
    expect(areas.map((a: any) => a.id)).toEqual(['a2', 'a1'])
    expect([areas[1].name, areas[1].routines[0].period.every]).toEqual(['Quarto de hóspedes', 3])
  })

  it('a ordem das áreas sobrevive a salvar e carregar de novo, mesmo com a lista fora de ordem', async () => {
    const s = sampleState()
    ;(s.areas as any[]).push({ ...s.areas[0], id: 'a3', name: 'Diversos', order: 2, routines: [{ ...s.areas[0].routines[1], id: 'r9' }] })
    await client.put('/api/state', s)
    // arrasta "Diversos" para o começo
    const moved = (await client.get('/api/state')).body
    moved.areas.find((a: any) => a.id === 'a3').order = 0
    moved.areas.filter((a: any) => a.id !== 'a3').forEach((a: any, i: number) => (a.order = i + 1))
    await client.put('/api/state', moved)
    expect((await client.get('/api/state')).body.areas.map((a: any) => a.id)).toEqual(['a3', 'a1', 'a2'])
  })

  it('adicionar e remover rotinas de uma área', async () => {
    await client.put('/api/state', sampleState())
    const s = sampleState()
    ;(s.areas[0] as any).routines = [s.areas[0].routines[1]]
    ;(s.areas[1].routines as any[]).push({ ...s.areas[1].routines[0], id: 'r4', name: 'Adubar', history: [1729300000000] })
    s.areas[1].routines[0].name = 'Regar'
    expect((await client.put('/api/state', s)).status).toBe(200)
    const areas = (await client.get('/api/state')).body.areas
    expect(areas[0].routines.map((r: any) => r.id)).toEqual(['r2'])
    expect(areas[1].routines.map((r: any) => [r.id, r.name, r.history.length])).toEqual([
      ['r3', 'Regar', 0],
      ['r4', 'Adubar', 1],
    ])
    expect(await count('routines')).toBe(3)
  })

  it('com mais de uma rotina, todas precisam de nome', async () => {
    const s = sampleState()
    s.areas[0].routines[1].name = ' '
    expect((await client.put('/api/state', s)).status).toBe(422)
  })

  it('uma área precisa de pelo menos uma rotina', async () => {
    const s = sampleState()
    ;(s.areas[0] as any).routines = []
    expect((await client.put('/api/state', s)).status).toBe(422)
  })

  it('períodos antigos são convertidos', async () => {
    const s = sampleState()
    s.areas[0].routines[0].period = { type: 'interval', every: 2, unit: 'weeks' } as any
    s.areas[1].routines[0].period = { type: 'monthly' } as any
    await client.put('/api/state', s)
    expect((await client.get('/api/state')).body.areas.map((a: any) => a.routines[0].period)).toEqual([
      { type: 'interval', every: 14, unit: 'days' },
      { type: 'interval', every: 30, unit: 'days' },
    ])
  })

  it('compromisso quinzenal é aceito', async () => {
    const s = sampleState()
    s.events[0].repeat = 'biweekly'
    expect((await client.put('/api/state', s)).status).toBe(200)
    expect((await client.get('/api/state')).body.events[0].repeat).toBe('biweekly')
  })

  it('notas: editar, adicionar e recusar texto grande demais', async () => {
    await client.put('/api/state', sampleState())
    const s = sampleState()
    s.notes[0].body = 'novo texto'
    s.notes.push({ id: 'n2', title: '', body: '', createdAt: 1729200000000, updatedAt: 1729200000000 })
    expect((await client.put('/api/state', s)).status).toBe(200)
    const notes = (await client.get('/api/state')).body.notes
    expect(notes.map((n: any) => [n.id, n.body])).toEqual([['n1', 'novo texto'], ['n2', '']])
    s.notes[0].body = 'x'.repeat(200_001)
    expect((await client.put('/api/state', s)).status).toBe(422)
  })

  describe('fotos das notas', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    const upload = async (c: Client, bytes = png, type = 'image/png') =>
      c.raw('POST', '/api/images', bytes, type)
    const idOf = (r: { bytes: Uint8Array }) => JSON.parse(new TextDecoder().decode(r.bytes)).id as string

    it('guarda e devolve a mesma imagem, com o tipo certo', async () => {
      const up = await upload(client)
      expect(up.status).toBe(201)
      const got = await client.raw('GET', `/api/images/${idOf(up)}`)
      expect(got.status).toBe(200)
      expect(got.headers.get('content-type')).toBe('image/png')
      expect(got.headers.get('cache-control')).toContain('private')
      expect([...got.bytes]).toEqual([...png])
    })

    it('recusa tipo desconhecido, conteúdo que não é imagem e arquivo grande', async () => {
      expect((await upload(client, png, 'text/html')).status).toBe(415)
      expect((await upload(client, new Uint8Array([1, 2, 3, 4, 5]), 'image/png')).status).toBe(415)
      const big = new Uint8Array(3_000_001)
      big.set(png)
      expect((await upload(client, big)).status).toBe(413)
    })

    it('exige login e cada usuário só vê as próprias fotos', async () => {
      const id = idOf(await upload(client))
      expect((await makeClient(db).raw('GET', `/api/images/${id}`)).status).toBe(401)
      expect((await makeClient(db).raw('POST', '/api/images', png, 'image/png')).status).toBe(401)
      const bia = await loggedIn(db, 'bia')
      expect((await bia.raw('GET', `/api/images/${id}`)).status).toBe(404)
    })

    it('ao salvar, apaga fotos antigas que nenhuma nota usa e mantém as usadas e as recentes', async () => {
      const used = idOf(await upload(client))
      const orphan = idOf(await upload(client))
      const fresh = idOf(await upload(client))
      await db.run((t) => t`update note_images set created_at = now() - interval '2 days' where id in ${t([used, orphan])}`)
      const s = sampleState()
      s.notes[0].body = `texto
[[img:${used}]]
mais texto`
      expect((await client.put('/api/state', s)).status).toBe(200)
      expect((await client.raw('GET', `/api/images/${used}`)).status).toBe(200)
      expect((await client.raw('GET', `/api/images/${orphan}`)).status).toBe(404)
      expect((await client.raw('GET', `/api/images/${fresh}`)).status).toBe(200)
    })
  })

  it('tarefa de área inexistente é recusada e nada é salvo', async () => {
    await client.put('/api/state', sampleState())
    const bad = sampleState()
    bad.tasks[0].areaId = 'nao-existe'
    expect((await client.put('/api/state', bad)).status).toBe(422)
    expect((await client.get('/api/state')).body.areas).toHaveLength(2)
  })

  it('uma falha no meio desfaz tudo (transação)', async () => {
    await client.put('/api/state', sampleState())
    const bad = sampleState()
    bad.areas[0].name = 'Nome novo'
    bad.events[0].date = '2026-02-31' // data impossível, só detectada ao gravar
    expect((await client.put('/api/state', bad)).status).toBe(422)
    expect((await client.get('/api/state')).body.areas[0].name).toBe('Quarto')
  })

  it('compromisso sem horário de início é recusado', async () => {
    const s = sampleState()
    s.events[0].start = ''
    expect((await client.put('/api/state', s)).status).toBe(422)
  })

  it('corpo inválido é recusado', async () => {
    expect((await client.put('/api/state', { areas: [{ name: 'sem id' }] })).status).toBe(422)
    expect((await client.put('/api/state', [1, 2, 3])).status).toBe(422)
  })

  it('estado vazio pode ser salvo', async () => {
    expect((await client.put('/api/state', {})).status).toBe(200)
    const saved = (await client.get('/api/state')).body
    expect(saved.areas).toEqual([])
  })

  it('nomes com aspas, emojis e SQL são guardados como texto', async () => {
    const s = sampleState()
    s.areas[0].name = `Robert'); DROP TABLE areas;-- 🍳 "x"`
    await client.put('/api/state', s)
    expect((await client.get('/api/state')).body.areas[0].name).toBe(s.areas[0].name)
    expect(await count('areas')).toBe(2)
  })
})
