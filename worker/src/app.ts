import { Hono } from 'hono'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { Sql } from 'postgres'
import type { ZodType } from 'zod'
import { loadState, replaceState, RevisionError, StateError } from './repository'
import { AppStateSchema, Credentials, Registration } from './schemas'
import { COOKIE_NAME, createToken, hashPassword, readToken, verifyPassword } from './security'

export interface Env {
  /** Pool de conexões da Cloudflare para o Postgres do Supabase. */
  HYPERDRIVE: { connectionString: string }
  /** Chave que assina a sessão (cookie). Trocar a chave desloga todo mundo. */
  JWT_SECRET: string
  SESSION_DAYS?: string
  /** "true" em produção (HTTPS); em http://localhost o cookie Secure não funciona. */
  COOKIE_SECURE?: string
  /** "false" fecha a criação de contas novas. */
  ALLOW_REGISTRATION?: string
  /** Teto de contas (protege o armazenamento gratuito do banco). Padrão: 1000. */
  MAX_USERS?: string
  /** Só para testes: roda tudo num schema temporário em vez do `public`. */
  DB_SCHEMA?: string
}

interface Deps {
  /** Abre a conexão com o banco para esta requisição. */
  connect(env: Env): Sql
  /** Fecha a conexão ao fim da requisição (omitir quando a conexão é compartilhada). */
  release?(sql: Sql, c: Context): void
}

type Vars = { sql: Sql; user: { id: string; username: string } }
type Ctx = Context<{ Bindings: Env; Variables: Vars }>

const SCHEMA_RE = /^[a-z_][a-z0-9_]*$/

/** Erros de conexão com o Postgres (banco pausado/fora do ar, limite de conexões, rede). */
export function isDbUnavailable(e: unknown): boolean {
  const code = String((e as { code?: unknown })?.code ?? '')
  return (
    /^(CONNECT_TIMEOUT|CONNECTION_|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN)/.test(code) ||
    /^(08|53|57P0|28)/.test(code) // conexão, falta de recursos/conexões, desligamento, autenticação
  )
}

export function createApp(deps: Deps) {
  const app = new Hono<{ Bindings: Env; Variables: Vars }>()

  app.use('/api/*', async (c, next) => {
    const sql = deps.connect(c.env)
    c.set('sql', sql)
    try {
      await next()
    } finally {
      deps.release?.(sql, c)
    }
  })

  /** Executa `fn` numa transação (no schema de testes, se houver). */
  const tx = <T>(c: Ctx, fn: (t: Sql) => Promise<T>): Promise<T> =>
    c.var.sql.begin(async (t) => {
      const schema = c.env.DB_SCHEMA
      if (schema) {
        if (!SCHEMA_RE.test(schema)) throw new Error('DB_SCHEMA inválido')
        await t.unsafe(`set local search_path to "${schema}"`)
      }
      return fn(t as unknown as Sql)
    }) as Promise<T>

  const json = (c: Ctx, status: number, detail: string, code?: string) =>
    c.json({ detail, ...(code ? { code } : {}) }, status as 400)

  async function parseBody<T>(c: Ctx, schema: ZodType<T>): Promise<{ ok: true; data: T } | { ok: false }> {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      body = undefined
    }
    const r = schema.safeParse(body)
    return r.success ? { ok: true, data: r.data } : { ok: false }
  }

  const startSession = async (c: Ctx, user: { id: string; username: string }) => {
    const days = Number(c.env.SESSION_DAYS ?? 30)
    setCookie(c, COOKIE_NAME, await createToken(user.id, c.env.JWT_SECRET, days), {
      httpOnly: true,
      sameSite: 'Lax',
      secure: c.env.COOKIE_SECURE === 'true',
      path: '/',
      maxAge: days * 86400,
    })
    return { id: user.id, username: user.username }
  }

  const requireUser = async (c: Ctx, next: () => Promise<void>) => {
    const token = getCookie(c, COOKIE_NAME)
    const id = token ? await readToken(token, c.env.JWT_SECRET) : null
    // se o banco falhar aqui o erro sobe (503), em vez de parecer "sessão expirada"
    const rows = id
      ? await tx(c, (t) => t<{ id: string; username: string }[]>`select id, username from users where id::text = ${id}`)
      : []
    if (!rows[0]) return json(c, 401, 'Não autenticado')
    c.set('user', rows[0])
    await next()
  }

  // ---------- saúde ----------
  app.get('/api/health', (c) => c.json({ status: 'ok' }))
  app.get('/api/health/db', async (c) => {
    await tx(c, (t) => t`select 1`)
    return c.json({ status: 'ok' })
  })

  // ---------- login ----------
  app.post('/api/auth/register', async (c) => {
    if (c.env.ALLOW_REGISTRATION === 'false') return json(c, 403, 'Criação de contas desativada')
    const body = await parseBody(c, Registration)
    if (!body.ok) return json(c, 422, 'Dados inválidos')
    const max = Number(c.env.MAX_USERS ?? 1000)
    const [{ n }] = await tx(c, (t) => t<{ n: number }[]>`select count(*)::int as n from users`)
    if (n >= max)
      return json(c, 403, 'O limite de contas deste site foi atingido. Tente novamente mais tarde.', 'users_limit')
    const username = body.data.username.toLowerCase()
    const hash = await hashPassword(body.data.password)
    try {
      const [user] = await tx(
        c,
        (t) => t<{ id: string; username: string }[]>`
          insert into users (id, username, password_hash) values (gen_random_uuid(), ${username}, ${hash})
          returning id, username`,
      )
      return c.json(await startSession(c, user), 201)
    } catch (e) {
      if ((e as { code?: string }).code === '23505') return json(c, 409, 'Esse usuário já está em uso')
      throw e
    }
  })

  app.post('/api/auth/login', async (c) => {
    const body = await parseBody(c, Credentials)
    if (!body.ok) return json(c, 422, 'Dados inválidos')
    const [user] = await tx(
      c,
      (t) => t<{ id: string; username: string; password_hash: string }[]>`
        select id, username, password_hash from users where username = ${body.data.username.toLowerCase()}`,
    )
    // com usuário inexistente a verificação roda do mesmo jeito (mesmo tempo de resposta)
    if (!(await verifyPassword(user?.password_hash ?? null, body.data.password)) || !user)
      return json(c, 401, 'Usuário ou senha incorretos')
    return c.json(await startSession(c, user))
  })

  app.post('/api/auth/logout', (c) => {
    deleteCookie(c, COOKIE_NAME, { path: '/' })
    return c.body(null, 204)
  })

  app.get('/api/auth/me', requireUser, (c) => c.json(c.var.user))

  // ---------- dados do app ----------
  app.get('/api/state', requireUser, async (c) => {
    const data = await tx(c, (t) => loadState(t, c.var.user.id))
    // nunca reaproveitar uma resposta guardada: ela seria uma versão antiga dos dados
    c.header('Cache-Control', 'no-store')
    c.header('X-State-Rev', String(data?.rev ?? 0))
    return data ? c.json(data.state) : c.body(null, 204)
  })

  app.put('/api/state', requireUser, async (c) => {
    const body = await parseBody(c, AppStateSchema)
    if (!body.ok) return json(c, 422, 'Estado inválido')
    c.header('Cache-Control', 'no-store')
    // sem a versão lida, o aparelho não sabe se está desatualizado (app antigo aberto): não grava
    const expected = /^\d+$/.test(c.req.header('If-Match') ?? '') ? Number(c.req.header('If-Match')) : null
    if (expected === null) return json(c, 409, 'Atualize a página para continuar salvando', 'stale')
    try {
      const rev = await tx(c, (t) => replaceState(t, c.var.user.id, body.data, expected))
      c.header('X-State-Rev', String(rev))
      return c.json({ updatedAt: new Date().toISOString(), rev })
    } catch (e) {
      if (e instanceof RevisionError) {
        c.header('X-State-Rev', String(e.current))
        return json(c, 409, e.message, 'conflict')
      }
      if (e instanceof StateError) return json(c, 422, e.message)
      throw e
    }
  })

  // ---------- fotos das notas ----------
  const IMAGE_TYPES: Record<string, (b: Uint8Array) => boolean> = {
    'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
    'image/webp': (b) => b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45,
    'image/gif': (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46,
  }
  const MAX_IMAGE_BYTES = 3_000_000
  const MAX_IMAGES = 500

  app.post('/api/images', requireUser, async (c) => {
    const mime = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase()
    const isType = IMAGE_TYPES[mime]
    if (!isType) return json(c, 415, 'Formato de imagem não aceito (use JPEG, PNG, WebP ou GIF)')
    const declared = Number(c.req.header('content-length') ?? 0)
    if (declared > MAX_IMAGE_BYTES) return json(c, 413, 'Imagem grande demais (máximo 3 MB)')
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return json(c, 413, 'Imagem grande demais (máximo 3 MB)')
    if (!isType(bytes)) return json(c, 415, 'O arquivo não é uma imagem válida')
    const id = crypto.randomUUID()
    const ok = await tx(c, async (t) => {
      const [{ n }] = await t<{ n: number }[]>`select count(*)::int as n from note_images where user_id = ${c.var.user.id}`
      if (n >= MAX_IMAGES) return false
      await t`insert into note_images (user_id, id, mime, data) values (${c.var.user.id}, ${id}, ${mime}, ${bytes})`
      return true
    })
    if (!ok) return json(c, 403, 'Você chegou ao limite de fotos nas notas. Apague notas com fotos que não usa mais.', 'images_limit')
    return c.json({ id }, 201)
  })

  app.get('/api/images/:id', requireUser, async (c) => {
    const id = c.req.param('id') ?? ''
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return json(c, 404, 'Não encontrado')
    const [img] = await tx(
      c,
      (t) => t<{ mime: string; data: Uint8Array }[]>`select mime, data from note_images where user_id = ${c.var.user.id} and id = ${id}`,
    )
    if (!img) return json(c, 404, 'Não encontrado')
    return c.body(new Uint8Array(img.data), 200, {
      'Content-Type': img.mime,
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    })
  })

  app.notFound((c) => c.json({ detail: 'Não encontrado' }, 404))
  app.onError((e, c) => {
    console.error(e)
    if (isDbUnavailable(e))
      return c.json(
        {
          code: 'db_unavailable',
          detail:
            'O banco de dados está indisponível no momento. No plano gratuito do Supabase ele pode estar pausado por inatividade ou no limite de conexões. Tente de novo em instantes.',
        },
        503,
        { 'Retry-After': '30' },
      )
    return c.json({ code: 'internal', detail: 'Erro interno no servidor. Tente de novo em instantes.' }, 500)
  })
  return app
}
