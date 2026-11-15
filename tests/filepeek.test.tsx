import { expect, test } from 'claude-code/testing'

const MESSAGE = (text: string) =>
  ({
    plugin: 'filepeek',
    component: 'AssistantMessage',
    requestId: 'msg-1',
    surface: 'terminal',
    props: { text, isFirstOfReply: true },
  }) as const

test('a path in a reply becomes a link; a reply without one is left to the engine', async ($, on) => {
  // stands in for the engine: its own drawing is a Text reading "engine"
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })

  const linked = await $.ui.mount(MESSAGE('Board: `/Users/me/Desktop/a b.jpg` and https://example.org'))
  const md = await linked.find({ type: 'Markdown' })
  expect(md?.text).toContain('[`/Users/me/Desktop/a b.jpg`](file:///Users/me/Desktop/a%20b.jpg)')
  expect(md?.text).toContain('[https://example.org](https://example.org)')
  expect(await linked.find({ type: 'Text', text: /⏺/ })).toBeDefined()
  await linked.unmount()

  const plain = await $.ui.mount(MESSAGE('The route `/products`, the command `pnpm build`.'))
  expect((await plain.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  await plain.unmount()
})

test('Windows and Linux paths become links too, a site route does not', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const ui = await $.ui.mount(MESSAGE('Win `C:\\Users\\me\\a b.png`, Linux /home/me/report.pdf and /mnt/data/, route /products'))
  const md = await ui.find({ type: 'Markdown' })
  expect(md?.text).toContain('(file:///C:/Users/me/a%20b.png)')
  expect(md?.text).toContain('(file:///home/me/report.pdf)')
  expect(md?.text).toContain('(file:///mnt/data/)')
  expect(md?.text).not.toContain('file:///products')
  await ui.unmount()
})

test('an existing file and a URL get a clickable row under the reply, a missing file does not', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  // stands in for the file system: only report.pdf exists
  on('fs.stat', ($, e) => {
    if (e.path === '/home/me/report.pdf') return { value: { kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false } }
    return { deny: 'ENOENT' }
  })
  const ui = await $.ui.mount(MESSAGE('Report `/home/me/report.pdf`, missing `/home/me/gone.png`, site https://example.com/a'))
  const rows = await ui.findAll({ type: 'Button' })
  expect(rows).toHaveLength(2)
  expect(rows[0]?.text).toContain('report.pdf')
  expect(rows[1]?.text).toContain('example.com/a')
  await ui.unmount()
})

test('the empty pane says what to do', async ($, on) => {
  const ui = await $.ui.mount({
    plugin: 'filepeek',
    component: 'Pane',
    requestId: 'filepeek',
    surface: 'terminal',
    props: { title: 'Preview', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
  })
  expect(await ui.find({ type: 'Text', text: /Click an image path/ })).toBeDefined()
  await ui.unmount()
})
