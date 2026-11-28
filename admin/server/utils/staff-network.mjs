import { BlockList, isIP } from 'node:net'

export function staffNetworks(value) {
  if (!value?.trim()) return null
  const allowed = new BlockList()
  for (const entry of value.split(',')) {
    const [address, prefix, extra] = entry.trim().split('/')
    const version = isIP(address)
    if (!version || !prefix || !/^\d{1,3}$/.test(prefix) || extra !== undefined || Number(prefix) < 1 || Number(prefix) > (version === 4 ? 32 : 128)) return null
    allowed.addSubnet(address, Number(prefix), version === 4 ? 'ipv4' : 'ipv6')
  }
  return address => {
    const version = isIP(address)
    return Boolean(version && allowed.check(address, version === 4 ? 'ipv4' : 'ipv6'))
  }
}
