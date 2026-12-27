import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderComponent, RenderInput } from 'claude-code'

import type { Preview } from '../types'

const PANE = 'filepeek'
// Bump a shape tag when its fields change: a value stored by an older version is then not read.
const preview = atom({ plugin: 'filepeek', key: 'preview' } as const, null, { shape: 'preview-2' })
const recent = atom({ plugin: 'filepeek', key: 'recent' } as const, [], { shape: 'recent-1' })

const IMAGE = /\.(png|jpe?g|webp|gif|heic|bmp|tiff?)$/i
const VIDEO = /\.(mp4|mov|m4v|webm)$/i
/**
 * Real file roots only, so site routes in a reply ("/products") stay plain text:
 * macOS (/Users, /Volumes…), Linux (/home, /mnt, /media…), Windows (C:\ or C:/) and ~/.
 */
const ROOTS = /^(~[\\/]|\/(Users|Volumes|private|tmp|Applications|opt|var|etc|Library|System|home|mnt|media|srv|root|usr|workspaces?|data)\/|[A-Za-z]:[\\/])/
/** Where an unquoted path starts in running text (a loose form of ROOTS). */
const BARE_PATH = /(^|[\s(])((?:~[\\/]|\/|[A-Za-z]:[\\/])[^\s`<>()[\]"']+)/g
/** An unquoted path ends at a space, so one without an extension or a trailing slash may be cut short ("…/a b.jpg"). */
const ENDS_LIKE_PATH = /(\.[A-Za-z0-9]{1,6}|[\\/])$/
const RECENT_MAX = 12
const ROWS_MAX = 8
const DEFAULT_COLUMNS = 64
const DEFAULT_ROWS = 30
/** Rows above the picture in the pane: name, size, gap, buttons, gap. */
const HEADER_ROWS = 6
/** Terminals that draw real pictures (kitty graphics protocol or iTerm2 3.5+). */
const GRAPHIC_TERMINALS = /^(ghostty|kitty|iTerm\.app|WezTerm)$/i

/**
 * Fits the image into the pane. "quad": each cell is 2x2 pixels drawn as a two-colour quadrant block (▘▚▟…), for
 * terminals without graphics. "png": a downscaled PNG for terminals that draw pictures. Cells are ~1:2, so a 2x2
 * sub-pixel is a 1:2 rectangle.
 */
const PICTURE_PY = `
import sys, json, base64, io
from PIL import Image, ImageOps
p, mode, mc, mr = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
im = ImageOps.exif_transpose(Image.open(p)).convert("RGBA")
W, H = im.size
bg = Image.new("RGBA", im.size, (255, 255, 255, 255)); bg.alpha_composite(im); im = bg.convert("RGB")
wd = min(mc, 2 * mr * W / H)
cols = max(1, round(wd)); rows = max(1, round(wd * H / W / 2))
res = {"width": W, "height": H, "columns": cols, "rows": rows}
if mode == "png":
    # an Image source holds at most 2 MiB: shrink until it fits
    k = min(12, 2048 / cols, 1024 / rows)
    while True:
        small = im.resize((max(1, round(cols * k)), max(1, round(rows * 2 * k))), Image.LANCZOS)
        buf = io.BytesIO(); small.save(buf, "PNG", optimize=True)
        if buf.tell() < 1900000 or k < 2: break
        k *= 0.75
    res["png"] = base64.b64encode(buf.getvalue()).decode()
else:
    import struct
    im = im.resize((cols * 2, rows * 2), Image.LANCZOS); d = im.load()
    # bits: top-left 8, top-right 4, bottom-left 2, bottom-right 1 -> foreground pixels
    GLYPH = {8: 0x2598, 4: 0x259D, 2: 0x2596, 1: 0x2597, 12: 0x2580, 10: 0x258C, 9: 0x259A}
    out = bytearray()
    for cy in range(rows):
        for cx in range(cols):
            px = (d[2*cx, 2*cy], d[2*cx+1, 2*cy], d[2*cx, 2*cy+1], d[2*cx+1, 2*cy+1])
            bits = (8, 4, 2, 1)
            best = None
            for mask in (0, 8, 4, 2, 1, 12, 10, 9):
                fg = [px[i] for i in range(4) if mask & bits[i]]
                bk = [px[i] for i in range(4) if not mask & bits[i]]
                mf = tuple(sum(c[j] for c in fg) // len(fg) for j in range(3)) if fg else None
                mb = tuple(sum(c[j] for c in bk) // len(bk) for j in range(3))
                err = sum((c[j] - mf[j]) ** 2 for c in fg for j in range(3)) + sum((c[j] - mb[j]) ** 2 for c in bk for j in range(3))
                if best is None or err < best[0]:
                    best = (err, mask, mf or mb, mb)
            _, mask, f, b = best
            out += struct.pack("<III", GLYPH.get(mask, 0x20), (f[0] << 16) | (f[1] << 8) | f[2], (b[0] << 16) | (b[1] << 8) | b[2])
    res["cells"] = base64.b64encode(bytes(out)).decode()
print(json.dumps(res))
`

type Platform = 'mac' | 'win' | 'linux'
type Lang = 'en' | 'tr'

/** Interface text: Turkish when Claude Code's language setting (or the locale) is Turkish, English otherwise. */
const TEXT = {
  en: {
    title: 'Preview',
    empty: 'Click an image path in a reply to preview it here. Links and other files open in their own app.',
    open: 'Open',
    reveal: { mac: 'Show in Finder', win: 'Show in Explorer', linux: 'Show in folder' },
    recent: 'Recent images',
    preparing: 'Preparing…',
    failed: 'Preview failed: ',
    cannotDraw: 'This screen cannot draw the preview; use "Open".',
    needPython: 'Previews need Python 3 with Pillow (pip install pillow). Use "Open" meanwhile.',
    unknown: 'unknown error',
    more: (n: number) => `+${n} more`,
    openFailed: 'Could not open: ',
    quickLookFailed: 'Quick Look failed: ',
    command: 'Open the preview pane; with a path, show that file (/peek ~/Desktop/a.jpg)',
    commandHint: '[file path]',
    paneOpened: 'Preview pane opened.',
    opened: 'Opened: ',
    previewing: 'Previewing: ',
  },
  tr: {
    title: 'Önizleme',
    empty: 'Mesajlardaki bir görsel yoluna tıkla, burada açılır. Linkler ve diğer dosyalar kendi uygulamasında açılır.',
    open: 'Aç',
    reveal: { mac: "Finder'da göster", win: 'Klasörde göster', linux: 'Klasörde göster' },
    recent: 'Son görseller',
    preparing: 'Hazırlanıyor…',
    failed: 'Önizleme üretilemedi: ',
    cannotDraw: 'Bu ekranda önizleme çizilemiyor; "Aç" ile aç.',
    needPython: 'Önizleme için Python 3 ve Pillow gerekli (pip install pillow). Şimdilik "Aç" ile açabilirsin.',
    unknown: 'bilinmeyen hata',
    more: (n: number) => `+${n} daha`,
    openFailed: 'Açılamadı: ',
    quickLookFailed: 'Quick Look açılamadı: ',
    command: 'Önizleme panelini aç; yol verilirse o dosyayı göster (/peek ~/Desktop/a.jpg)',
    commandHint: '[dosya yolu]',
    paneOpened: 'Önizleme paneli açıldı.',
    opened: 'Açıldı: ',
    previewing: 'Önizleniyor: ',
  },
} as const

// Module variables: reset on reload, filled again by session.start.
let home = ''
let graphics = false
let platform: Platform = 'linux'
let lang: Lang = 'en'
/** A Python with Pillow, found on the first preview (python3 → python → py -3); [] means none. */
let python: string[] | null = null
let paneColumns = DEFAULT_COLUMNS
let paneRows = DEFAULT_ROWS

const t = () => TEXT[lang]
const isDrive = (p: string) => /^[A-Za-z]:[\\/]/.test(p)
const isHome = (p: string) => /^~[\\/]/.test(p)
/** A file:// URL; a Windows path becomes file:///C:/… with forward slashes. */
const fileUrl = (path: string) => {
  const p = path.replace(/\\/g, '/')
  return 'file://' + (isDrive(p) ? '/' : '') + encodeURI(p).replace(/#/g, '%23').replace(/\?/g, '%3F')
}
/** The path of a file:// URL; on Windows /C:/a/b → C:\a\b. */
function fromFileUrl(href: string): string {
  let p = href.slice('file://'.length)
  try { p = decodeURI(p).replace(/%23/g, '#').replace(/%3F/g, '?') } catch { /* keep as is */ }
  if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1)
  return platform === 'win' && isDrive(p) ? p.replace(/\//g, '\\') : p
}
const expand = (path: string) => (isHome(path) && home ? home + path.slice(1) : path)
const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
const dirName = (path: string) => path.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '') || path
const trimSep = (path: string) => (isDrive(path) && path.length <= 3 ? path : path.replace(/[\\/]+$/, '') || '/')

function asPath(raw: string): string | null {
  const p = raw.trim().replace(/[.,;:!?]+$/, '')
  if (!ROOTS.test(p) || p.includes('\n') || p.length > 1024) return null
  if (isHome(p) && !home) return null
  return p
}

/** A path link drawn in code colour, so it does not read as plain text. */
const pathLink = (p: string) => (p.includes('`') ? `[${p}](${fileUrl(expand(p))})` : `[\`${p}\`](${fileUrl(expand(p))})`)

/**
 * Turns file paths and bare URLs in a reply into markdown links. Code fences and existing links stay as they are.
 * Returns null when nothing changed.
 */
export function linkify(md: string): string | null {
  let changed = false
  const out = md.split(/(```[\s\S]*?```)/g).map(part => {
    if (part.startsWith('```')) return part
    const kept: string[] = []
    const keep = (s: string) => `\u0000${kept.push(s) - 1}\u0000`
    let s = part.replace(/\[[^\]\n]*\]\([^)\n]*\)/g, keep)
    // inside `…`: a path or URL becomes a link, anything else is left alone
    s = s.replace(/`([^`\n]+)`/g, (m, inner: string) => {
      if (/^https?:\/\/\S+$/.test(inner)) { changed = true; return keep(`[${inner}](${inner})`) }
      const p = asPath(inner)
      if (p) { changed = true; return keep(pathLink(p)) }
      return keep(m)
    })
    s = s.replace(/https?:\/\/[^\s<>()[\]`]+/g, raw => {
      const url = raw.replace(/[.,;:!?'"]+$/, '')
      changed = true
      return keep(`[${url}](${url})`) + raw.slice(url.length)
    })
    s = s.replace(BARE_PATH, (m, lead: string, raw: string) => {
      const p = asPath(raw)
      if (!p || !ENDS_LIKE_PATH.test(p)) return m
      changed = true
      return lead + keep(pathLink(p)) + raw.slice(p.length)
    })
    return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => kept[Number(i)] ?? '')
  })
  return changed ? out.join('') : null
}

type Found = { kind: 'path' | 'rel' | 'url'; value: string; at: number }

/**
 * The paths and URLs a reply mentions, in order and once each. "rel": a relative path inside `…`, without spaces,
 * with an extension or a slash, resolved against the session's directory; whether it exists is checked when drawn.
 */
export function collect(md: string): Found[] {
  const text = md.replace(/```[\s\S]*?```/g, m => ' '.repeat(m.length))
  const out: Found[] = []
  const add = (kind: Found['kind'], value: string, at: number) => out.push({ kind, value, at })
  for (const m of text.matchAll(/\[[^\]\n]*\]\(([^)\n]+)\)/g)) {
    const href = (m[1] ?? '').trim()
    if (href.startsWith('file://')) add('path', fromFileUrl(href), m.index ?? 0)
    else if (/^https?:\/\//.test(href)) add('url', href, m.index ?? 0)
    else if (asPath(href)) add('path', href, m.index ?? 0)
  }
  const links = text.replace(/\[[^\]\n]*\]\([^)\n]*\)/g, m => ' '.repeat(m.length))
  for (const m of links.matchAll(/`([^`\n]+)`/g)) {
    const inner = (m[1] ?? '').trim()
    const p = asPath(inner)
    if (/^https?:\/\/\S+$/.test(inner)) add('url', inner, m.index ?? 0)
    else if (p) add('path', p, m.index ?? 0)
    else if (/^[\w.@+\-/]+$/.test(inner) && !/^[-/\d]/.test(inner) && /(\.[A-Za-z0-9]{1,6}$|\/)/.test(inner)) add('rel', inner, m.index ?? 0)
  }
  const bare = links.replace(/`[^`\n]+`/g, m => ' '.repeat(m.length))
  for (const m of bare.matchAll(/https?:\/\/[^\s<>()[\]`]+/g)) add('url', m[0].replace(/[.,;:!?'"]+$/, ''), m.index ?? 0)
  for (const m of bare.matchAll(BARE_PATH)) {
    const p = asPath(m[2] ?? '')
    if (p && ENDS_LIKE_PATH.test(p)) add('path', p, (m.index ?? 0) + (m[1] ?? '').length)
  }
  const seen = new Set<string>()
  return out.sort((a, b) => a.at - b.at).filter(f => {
    const k = f.kind === 'url' ? f.value : trimSep(f.value)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

type Target = { kind: 'file' | 'dir'; path: string } | { kind: 'url'; url: string }

/** So a path is not checked on every redraw: one that exists is remembered 60 s, a missing one 5 s (it may appear). */
const statCache = new Map<string, { kind: 'file' | 'dir' | null; at: number }>()

async function kindOf($: EngineInterface, abs: string): Promise<'file' | 'dir' | null> {
  const now = Date.now()
  const c = statCache.get(abs)
  if (c && now - c.at < (c.kind ? 60000 : 5000)) return c.kind
  const s = await $.fs.stat(abs).catch(() => null)
  const kind = s ? (s.kind === 'dir' ? 'dir' : 'file') : null
  if (statCache.size > 500) statCache.clear()
  statCache.set(abs, { kind, at: now })
  return kind
}

/** The mentioned files and folders that exist, and every URL. */
async function targets($: EngineInterface, found: Found[]): Promise<Target[]> {
  if (found.length === 0) return []
  const cwd = found.some(f => f.kind === 'rel') ? await $.session.cwd().catch(() => '') : ''
  const out: Target[] = []
  for (const f of found) {
    if (f.kind === 'url') { out.push({ kind: 'url', url: f.value }); continue }
    if (f.kind === 'path' && isHome(f.value) && !home) continue
    const sep = platform === 'win' ? '\\' : '/'
    const raw = f.kind === 'rel' ? (cwd ? cwd + sep + (platform === 'win' ? f.value.replace(/\//g, '\\') : f.value) : '') : expand(f.value)
    if (!raw) continue
    const abs = trimSep(raw)
    const kind = await kindOf($, abs)
    if (kind) out.push({ kind, path: abs })
  }
  return out
}

const shortDir = (path: string) => {
  const dir = dirName(path)
  const d = home && (dir === home || dir.startsWith(home + '/') || dir.startsWith(home + '\\')) ? '~' + dir.slice(home.length) : dir
  return d.length > 44 ? d.slice(0, 14) + '…' + d.slice(-29) : d
}
const icon = (x: Target) =>
  x.kind === 'url' ? '🔗' : x.kind === 'dir' ? '📁' : IMAGE.test(x.path) ? '📷' : VIDEO.test(x.path) ? '🎬' : '📄'
const hostOf = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

/** The first Python with Pillow: python3 on macOS/Linux, python or py -3 on Windows. */
async function findPython($: EngineInterface): Promise<string[]> {
  if (python) return python
  for (const cmd of [['python3'], ['python'], ['py', '-3']]) {
    const r = await $.process.run([...cmd, '-c', 'import PIL'], { timeoutMs: 15000 }).catch(() => null)
    if (r && r.exitCode === 0) return (python = cmd)
  }
  return (python = [])
}

async function makePreview($: EngineInterface, path: string): Promise<Preview> {
  try {
    const py = await findPython($)
    if (py.length === 0) return { path, width: 0, height: 0, error: t().needPython }
    const mode = graphics ? 'png' : 'quad'
    const r = await $.process.run([...py, '-I', '-c', PICTURE_PY, path, mode, String(paneColumns), String(paneRows)], { timeoutMs: 30000 })
    if (r.exitCode !== 0) {
      const last = r.stderr.trim().split('\n').at(-1) ?? t().unknown
      return { path, width: 0, height: 0, error: last.slice(0, 200) }
    }
    const v = JSON.parse(r.stdout) as Omit<Preview, 'path'>
    return { path, ...v }
  } catch (err) {
    return { path, width: 0, height: 0, error: String(err).slice(0, 200) }
  }
}

async function showImage($: EngineInterface, path: string) {
  await $.ui.open({ id: PANE, title: t().title, columns: DEFAULT_COLUMNS, closeOnEscape: true })
  await update($, recent, list => [path, ...list.filter(p => p !== path)].slice(0, RECENT_MAX))
  await update($, preview, () => ({ path, width: 0, height: 0 }))
  // on a pane's first opening its width is known only after it is drawn
  await $.clock.sleep(120)
  const made = await makePreview($, path)
  await update($, preview, () => made)
}

/** macOS Quick Look window: full quality, closed with Esc or space. The process lives while the window is open. */
function quickLook($: EngineInterface, path: string) {
  void (async () => {
    try {
      for await (const _ of $.process.spawn({ argv: ['qlmanage', '-p', path] })) { /* output not needed */ }
    } catch (err) {
      $.ui.toast(`${t().quickLookFailed}${String(err)}`.slice(0, 200))
    }
  })()
}

async function run($: EngineInterface, argv: string[], anyExit = false) {
  const r = await $.process.run(argv, { timeoutMs: 15000 }).catch(err => ({ exitCode: 1, stderr: String(err) }))
  if (r.exitCode !== 0 && !anyExit) $.ui.toast(`${t().openFailed}${r.stderr.trim().split('\n').at(-1) ?? ''}`.slice(0, 200))
}

/** Opens a file, folder or URL in its default app: macOS open, Windows Start-Process, Linux xdg-open. */
function openTarget($: EngineInterface, target: string) {
  if (platform === 'mac') return run($, ['open', target])
  if (platform === 'win') return run($, ['powershell', '-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath '${target.replace(/'/g, "''")}'`])
  return run($, ['xdg-open', target])
}

/** Shows a file in its folder: Finder, Explorer (which exits 1 even on success), or the folder itself on Linux. */
function reveal($: EngineInterface, path: string) {
  if (platform === 'mac') return run($, ['open', '-R', path])
  if (platform === 'win') return run($, ['explorer', `/select,${path}`], true)
  return run($, ['xdg-open', dirName(path)])
}

/** A clicked link: image → pane, other file or folder → default app, URL → browser. */
async function handleLink($: EngineInterface, href: string) {
  if (href.startsWith('file://')) {
    const path = fromFileUrl(href)
    if (IMAGE.test(path)) return showImage($, path)
    return openTarget($, path)
  }
  if (/^https?:\/\//.test(href)) return openTarget($, href)
}

async function detectLang($: EngineInterface): Promise<Lang> {
  const rows = await $.config.list().catch(() => [])
  const row = rows.find(r => r.key === 'language')
  const v = typeof row?.value === 'string' ? row.value.trim().toLowerCase() : ''
  if (v) return /^(tr|turk)/.test(v) ? 'tr' : 'en'
  const locale = (await $.env.get('LC_ALL')) || (await $.env.get('LC_MESSAGES')) || (await $.env.get('LANG')) || ''
  return /^tr/i.test(locale) ? 'tr' : 'en'
}

/** One row per target: a click on the name opens it; a file also has a button that shows it in its folder. */
function targetRows($: EngineInterface, e: RenderInput<RenderComponent, 'terminal'>, list: Target[]) {
  if (list.length === 0) return null
  const { Box, Text, Button } = $.ui.resolve(e)
  const shown = list.slice(0, ROWS_MAX)
  const press = (x: Target) => () =>
    void (x.kind === 'url' ? openTarget($, x.url) : x.kind === 'file' && IMAGE.test(x.path) ? showImage($, x.path) : openTarget($, x.path))
  return (
    <Box flexDirection="column" marginTop={1}>
      {shown.map((x, i) => (
        <Box key={`r-${i}`} flexDirection="row">
          <Text dimColor>{i === 0 ? '  ⎿  ' : '     '}</Text>
          <Button key={`f-${x.kind === 'url' ? x.url : x.path}`} plain onPress={press(x)}>
            {`${icon(x)} ${x.kind === 'url' ? hostOf(x.url) : baseName(x.path)}`}
            <Text dimColor>{x.kind === 'url' ? '' : `  ${shortDir(x.path)}`}</Text>
          </Button>
          {x.kind === 'file' && (
            <Box marginLeft={2} flexShrink={0}>
              <Button key={`d-${x.path}`} plain dimColor onPress={() => void reveal($, x.path)}>{`↗ ${t().reveal[platform]}`}</Button>
            </Box>
          )}
        </Box>
      ))}
      {list.length > shown.length && <Text dimColor>{`     ${t().more(list.length - shown.length)}`}</Text>}
    </Box>
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if ((await $.env.get('OS')) === 'Windows_NT') platform = 'win'
    else {
      const u = await $.process.run(['uname', '-s']).catch(() => null)
      platform = u && u.stdout.trim() === 'Darwin' ? 'mac' : 'linux'
    }
    home = (platform === 'win' ? await $.env.get('USERPROFILE') : await $.env.get('HOME')) ?? (await $.env.get('HOME')) ?? ''
    graphics = GRAPHIC_TERMINALS.test((await $.env.get('TERM_PROGRAM')) ?? '') || Boolean(await $.env.get('KITTY_WINDOW_ID'))
    lang = await detectLang($)
    await $.command.register({ name: 'peek', description: t().command, argumentHint: t().commandHint })
    return started
  })

  on('command.run', { command: 'peek' }, async ($, e) => {
    const raw = String(e.args ?? '').trim().replace(/^["'`]|["'`]$/g, '')
    if (!raw) {
      await $.ui.open({ id: PANE, title: t().title })
      return { text: t().paneOpened }
    }
    const path = expand(raw)
    if (!IMAGE.test(path)) {
      await openTarget($, path)
      return { text: t().opened + path }
    }
    await showImage($, path)
    return { text: t().previewing + path }
  })

  // Paths and URLs in a reply become links, and under the reply each existing file, folder or URL gets a row that
  // lights up under the pointer and opens on click (an image in the pane). With neither, the engine's own drawing stays.
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isSummary) return next(e)
    const text = linkify(e.props.text)
    const list = await targets($, collect(e.props.text))
    if (!text && list.length === 0) return next(e)
    const { Box, Text, Markdown } = $.ui.resolve(e)
    const rows = targetRows($, e, list)
    return (
      <Box flexDirection="column">
        <Box flexDirection="row">
          <Box width={2} flexShrink={0}>
            <Text>{e.props.isFirstOfReply ? '⏺' : ' '}</Text>
          </Box>
          <Box flexGrow={1} flexShrink={1}>
            <Markdown key={`m-${e.requestId}`} text={text ?? e.props.text} onLinkPress={link => void handleLink($, link.href)} />
          </Box>
        </Box>
        {rows}
      </Box>
    )
  })

  // Files Claude sends with SendUserFile get the same rows under the tool's own result.
  on('ui.render', { component: 'ToolResult', props: { tool: 'SendUserFile' } }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isErrored) return next(e)
    const sent = (e.props.output as { attachments?: { path: string }[] } | undefined)?.attachments ?? []
    const list = await targets($, sent.map((a, at) => ({ kind: 'path' as const, value: a.path, at })))
    if (list.length === 0) return next(e)
    const { Box } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {await next(e)}
        {targetRows($, e, list)}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    paneColumns = Math.max(16, Math.min(250, e.props.bodyColumns))
    paneRows = Math.max(6, Math.min(250, (e.props.scroll?.bodyRows ?? DEFAULT_ROWS + HEADER_ROWS) - HEADER_ROWS))
    const { Box, Text, Button } = $.ui.resolve(e)
    const p = await read($, preview)
    const list = await read($, recent)
    const others = list.filter(x => x !== p?.path).slice(0, 6)
    if (!p) return <Text dimColor>{t().empty}</Text>
    let picture
    if (p.error) picture = <Text color="red">{t().failed}{p.error}</Text>
    else if (!p.columns || !p.rows) picture = <Text dimColor>{t().preparing}</Text>
    else if (e.surface === 'terminal' && p.png) {
      const { Image } = $.ui.resolve(e)
      picture = <Image key="picture" source={{ png: p.png }} columns={p.columns} rows={p.rows} alt={baseName(p.path)} />
    } else if (e.surface === 'terminal' && p.cells) {
      const { Raster } = $.ui.resolve(e)
      picture = <Raster key="picture" columns={p.columns} rows={p.rows} cells={p.cells} />
    } else picture = <Text dimColor>{t().cannotDraw}</Text>
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text bold wrap="truncate-middle">{baseName(p.path)}</Text>
          <Text dimColor>{p.width > 0 ? `${p.width} × ${p.height} px` : ' '}</Text>
        </Box>
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          {platform === 'mac' && <Button key="ql" variant="primary" hotkey="q" onPress={() => quickLook($, p.path)}>Quick Look</Button>}
          <Button key="open" variant={platform === 'mac' ? undefined : 'primary'} hotkey="o" onPress={() => void openTarget($, p.path)}>{t().open}</Button>
          <Button key="reveal" hotkey="f" onPress={() => void reveal($, p.path)}>{t().reveal[platform]}</Button>
        </Box>
        {picture}
        {others.length > 0 && (
          <Box flexDirection="column">
            <Text dimColor>{t().recent}</Text>
            {others.map(x => (
              <Button key={`r-${x}`} plain onPress={() => void showImage($, x)}>{baseName(x)}</Button>
            ))}
          </Box>
        )}
      </Box>
    )
  })
}
