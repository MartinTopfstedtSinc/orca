/* Rocket.Chat incoming webhook script for rc-post (Administration > Integrations > Incoming,
 * "Script Enabled", "Post as" the bot account). Accepts { text, roomId | channel, tmid } and
 * posts the text as the bot, into the thread when tmid is set. */
// eslint-disable-next-line no-unused-vars -- Rocket.Chat instantiates Script itself
class Script {
  process_incoming_request({ request }) {
    const body = request.content || {}
    const text = typeof body.text === 'string' ? body.text : ''
    const channel = body.roomId || body.channel
    if (!text.trim() || !channel) {
      return { error: { success: false, message: 'text and roomId or channel are required' } }
    }
    const content = { text, channel: String(channel) }
    if (body.tmid) {
      content.tmid = String(body.tmid)
    }
    return { content }
  }
}
