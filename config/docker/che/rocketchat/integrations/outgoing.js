/* Rocket.Chat outgoing webhook script for rc-relay (Administration > Integrations > Outgoing,
 * "Script Enabled"). Sends only what the relay needs and drops messages it would ignore anyway,
 * so Rocket.Chat makes no request for them. Set BOT_USERNAME to the bot account's username. */
const BOT_USERNAME = 'orca-bot'

// eslint-disable-next-line no-unused-vars -- Rocket.Chat instantiates Script itself
class Script {
  prepare_outgoing_request({ request }) {
    const data = request.data || {}
    const user = String(data.user_name || '').toLowerCase()
    if (data.bot || user === BOT_USERNAME.toLowerCase() || data.isEdited || !data.text) {
      return null
    }
    return {
      url: request.url,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: {
        token: data.token,
        channel_id: data.channel_id,
        channel_name: data.channel_name,
        message_id: data.message_id,
        tmid: data.tmid || undefined,
        timestamp: data.timestamp,
        user_id: data.user_id,
        user_name: data.user_name,
        text: data.text
      }
    }
  }

  // The relay answers without text; returning false keeps Rocket.Chat from posting anything back.
  process_outgoing_response() {
    return false
  }
}
