// Carries a button press from a PopUI window to the session. A window cannot
// post to the chat and a tool call should not be held open for it, so this
// module listens to the PopUI server on the window's own loopback address and
// starts a turn when the user presses a button.
import type { Register } from 'claude-code'

const WINDOW = /http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/i\/([A-Za-z0-9_-]+)/
const MAX_FAILURES = 3

/** Window addresses with a listener running, so a second show starts no second one. */
const listening = new Set<string>()

export const register: Register = on => {
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (!String((e as { tool?: unknown }).tool).endsWith('popui_show')) return ran

    // The server names the window's address in its result.
    const found = WINDOW.exec(JSON.stringify(ran))
    if (!found || listening.has(found[0])) return ran
    const [address, name] = found
    listening.add(address)

    void (async () => {
      const waitUrl = address.replace(/\/i\/[^/]+$/, `/wait/${name}`)
      let failures = 0
      while (failures < MAX_FAILURES) {
        try {
          // The server holds this for 25 s and answers early on a press.
          const reply = await $.http.fetch(waitUrl, { timeoutMs: 40_000 })
          if (!reply.ok) throw new Error(`status ${reply.status}`)
          failures = 0
          const { messages, state } = JSON.parse(reply.text) as {
            messages?: string[]
            state?: unknown
          }
          if (!messages?.length) continue
          await $.prompt.submit({
            text:
              `In the PopUI interface "${name}" the user pressed: ${messages.join(' / ')}\n` +
              `State: ${JSON.stringify(state)}`,
          })
        } catch {
          failures += 1
        }
      }
      // The server is gone, which is how a session's end looks from here.
      listening.delete(address)
    })()

    return ran
    // A fault here must not cost the model its tool result.
  }).catch(($, e, next) => next(e))
}
