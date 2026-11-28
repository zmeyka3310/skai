export function demoData(now) {
  const hour = 3600000
  const date = offset => new Date(now + offset * hour).toISOString()
  const buildings = ['невский проспект|28', 'лиговский проспект|100', 'улица ленина|5', 'садовая улица|12', 'улица рубинштейна|7']
  const topics = [['SALES', 'tariffs'], ['TECH_SUPPORT', 'troubleshooting'], ['SALES', 'address_check'], ['BILLING', 'charges'], ['SALES', 'router']]
  const events = []
  for (let h = 1; h <= 1440; h++) {
    const volume = Math.max(1, Math.round(7 + 5 * Math.sin(h * Math.PI / 12 + 1) + 2 * Math.cos(h * 1.7)))
    for (let i = 0; i < volume; i++) {
      const t = h * 7 + i * 11
      const at = date(-h + i / 30)
      const channel = t % 4 === 0 ? 'voice' : 'chat'
      const [category, intent] = topics[t % topics.length]
      const kind = channel === 'voice' ? 'voice_agent' : t % 7 < 2 ? 'canned' : 'agent'
      events.push({ type: 'turn', at, channel, kind, category: channel === 'chat' ? category : null,
        intent: channel === 'chat' ? intent : null, deciderMs: channel === 'chat' ? 140 + t * 37 % 510 : null,
        agentMs: kind !== 'canned' ? 820 + t * 167 % 4100 : null, degraded: t % 67 === 0, outcome: t % 113 === 0 ? 'error' : null })
      events.push({ type: 'dialogue', dialogue: `demo-${h}-${i}`, at, channel,
        outcome: t % 19 === 0 ? 'handoff' : t % 13 === 0 || t % 43 === 0 ? 'success' : t % 37 === 0 ? 'failure' : 'unknown' })
      if (t % 13 === 0) events.push({ type: 'lead', at, address: buildings[t % 5], tariff: ['home-500', 'start-200', 'gigabit-1000'][Math.floor(t / 13) % 3] })
      if (t % 24 === 0) events.push({ type: 'incident', at, address: buildings[t % 5], severity: t % 5 === 0 ? 'high' : 'medium' })
      if (t % 19 === 0) events.push({ type: 'escalation', at, channel })
      if (t % 43 === 0) events.push({ type: 'visit', at, date: date(24 + 24 * (t % 4)).slice(0, 10), from: t % 2 ? '12:00' : '16:00', to: t % 2 ? '14:00' : '18:00' })
    }
  }
  events.push({ type: 'notification', channel: 'voice', at: date(-2), address: buildings[1], count: 4 })
  return {
    events,
    outages: [
      { address: buildings[1], from: date(-3), until: date(1.5), etaKnown: true },
      { address: buildings[3], from: date(-16), until: date(-13), etaKnown: true },
      { address: buildings[4], from: date(16), until: date(19), etaKnown: true },
    ],
    signals: [
      { address: buildings[0], count: 2, threshold: 3, windowHours: 24, observedAt: date(-1), flaggedAt: null },
      { address: buildings[1], count: 4, threshold: 3, windowHours: 24, observedAt: date(-2), flaggedAt: date(-2) },
      { address: buildings[2], count: 1, threshold: 3, windowHours: 24, observedAt: date(-3), flaggedAt: null },
    ],
  }
}
