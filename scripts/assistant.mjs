import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const target = process.env.ASSISTANT_HTML
  ? pathToFileURL(process.env.ASSISTANT_HTML).href
  : new URL('../dist/Sitefold.html', import.meta.url).href
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})

try {
  for (const width of [1340, 820, 375]) {
    const page = await browser.newPage({
      viewport: { width, height: 846 },
      hasTouch: width < 1000,
      acceptDownloads: true,
    })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => {
      if (/^https?:/.test(request.url())) errors.push(request.url())
    })
    await page.context().setOffline(true)
    await page.goto(target)
    await page.locator('.sf-board').waitFor()
    const menu = page.locator('.sf-project')
    const modal = page.locator('dialog[open]')
    const log = modal.getByRole('log', { name: 'Conversation' })
    const heading = (name) => log.getByRole('heading', { name })
    const button = (name, root = modal) => root.getByRole('button', { name, exact: true })
    const open = async () => {
      await menu.locator('> button').click()
      await button('Project studio', menu).click()
      await button('Assistant').click()
    }
    const ask = async (text) => {
      await modal.getByRole('textbox', { name: 'Ask about this project' }).fill(text)
      await button('Ask').click()
    }
    const backup = async () => {
      await page.getByRole('button', { name: 'Export', exact: true }).click()
      const event = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Project backup', exact: true }).click()
      return JSON.parse(await readFile(await (await event).path(), 'utf8')).project
    }
    const close = async () => {
      await modal.getByRole('button', { name: 'Close', exact: true }).click()
      await modal.waitFor({ state: 'hidden' })
    }

    const original = await backup()
    const [ground] = original.floors
    const studioRoom = ground.rooms[0]
    await open()
    await button('What is the total floor area?').click()
    await heading(/^Floor area .* m²$/).waitFor()
    await ask('In square feet?')
    await heading(/^Floor area .* ft²$/).waitFor()
    await ask('What is the estimate total?')
    await heading(/^Estimate total/).waitFor()
    await ask('What changed since the original layout?')
    await heading(/saved layout/i).waitFor()
    if (process.env.ASSISTANT_SHOTS)
      await page.screenshot({ path: process.env.ASSISTANT_SHOTS + '/assistant-' + width + '.png' })
    assert.ok(
      await modal.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1),
      'modal overflow at ' + width,
    )

    await ask('Set ceiling height to 2.85 m')
    await heading('Set ceiling height to 2.85 m').waitFor()
    await button('Discard preview').click()
    await heading('Preview discarded').waitFor()
    await close()
    assert.equal((await backup()).floors[0].rooms[0].height, studioRoom.height)

    await open()
    await heading('Preview discarded').waitFor()
    await ask('Set ceiling height to 2.85 m')
    await button('Apply change').click()
    await heading('Change applied').last().waitFor()
    await ask('Add a note: Verify the window width')
    await heading('Add field note').waitFor()
    await button('Apply change').click()
    await ask('Add a flooring estimate line at 32 per m²')
    await heading('Add Flooring to estimate').waitFor()
    await button('Apply change').click()
    await heading('Change applied').last().waitFor()
    await ask('Show open field notes')
    await log.getByText('Open · Verify the window width', { exact: true }).waitFor()
    await button('Clear conversation').click()
    await log.getByRole('heading', { name: 'Ask your project' }).waitFor()
    assert.equal(await log.getByRole('article').count(), 0)
    await close()
    const edited = await backup()
    assert.equal(edited.floors[0].rooms[0].height, 2.85)
    assert.equal(edited.floors[0].rooms[0].notes.at(-1).text, 'Verify the window width')
    assert.equal(edited.estimate.items.at(-1).rate, 32)
    assert.equal(edited.estimate.items.length, original.estimate.items.length + 1)
    assert.deepEqual(errors, [])
    await page.close()
    console.log('Verified offline assistant, conversation reset and previewed edits at width', width)
  }

  const native = await browser.newPage({ viewport: { width: 820, height: 900 }, hasTouch: true })
  await native.context().setOffline(true)
  await native.addInitScript(() => {
    const calls = []
    globalThis.sitefoldAssistantTestCalls = calls
    globalThis.webkit = {
      messageHandlers: {
        sitefoldAssistant: {
          async postMessage(packet) {
            if (packet.type === 'status') return { status: 'ready' }
            calls.push(packet)
            const id = packet.candidates.find((place) => place.name === 'Kitchen')?.id
            return packet.question.includes('working')
              ? { status: 'ready', intent: 'edit', metric: 'area', ids: [id] }
              : { status: 'ready', intent: 'measure', metric: 'area', ids: [id] }
          },
        },
      },
    }
  })
  await native.goto(target)
  const menu = native.locator('.sf-project')
  const modal = native.locator('dialog[open]')
  await menu.locator('> button').click()
  await menu.getByRole('button', { name: 'Project studio', exact: true }).click()
  await modal.getByRole('button', { name: 'Assistant', exact: true }).click()
  await modal.getByText('Apple Intelligence ready').waitFor()
  const question = modal.getByRole('textbox', { name: 'Ask about this project' })
  await question.fill('How spacious are the cooking quarters?')
  await modal.getByRole('button', { name: 'Ask', exact: true }).click()
  await modal.getByText('Interpreted with Apple Intelligence').waitFor()
  await modal.getByRole('heading', { name: /^Floor area · 20.2 m²$/ }).waitFor()
  await question.fill('How spacious are the working quarters?')
  await modal.getByRole('button', { name: 'Ask', exact: true }).click()
  await modal.getByRole('heading', { name: 'Try a project question' }).waitFor()
  assert.equal(await modal.getByRole('button', { name: 'Apply change' }).count(), 0)
  const calls = await native.evaluate(() => globalThis.sitefoldAssistantTestCalls)
  assert.equal(calls.length, 2)
  for (const call of calls) {
    assert.deepEqual(Object.keys(call).sort(), ['candidates', 'previous', 'question', 'type'])
    assert.ok(
      call.candidates.every((place) =>
        Object.keys(place).every((key) => ['id', 'name', 'kind', 'floor'].includes(key)),
      ),
    )
  }
  await native.close()
  console.log('Verified mocked iPad interpretation bridge and rejected model edit intent')
} finally {
  await browser.close()
}
