import { getHostingProvider } from '../index'
import { CloudflareSaasHostingProvider } from '../cloudflare'
import { VercelHostingProvider } from '../vercel'
import { ManualHostingProvider } from '../manual'

describe('HU-516 · proveedor de dominios por comercio (piloto)', () => {
  const prev = process.env.HOSTING_PROVIDER
  afterEach(() => { process.env.HOSTING_PROVIDER = prev })
  it('sin fijar usa el proveedor global', () => {
    process.env.HOSTING_PROVIDER = 'vercel'
    expect(getHostingProvider({ hosting_provider: null })).toBeInstanceOf(VercelHostingProvider)
  })
  it('un comercio del piloto usa Cloudflare aunque el global sea Vercel', () => {
    process.env.HOSTING_PROVIDER = 'vercel'
    expect(getHostingProvider({ hosting_provider: 'cloudflare' })).toBeInstanceOf(CloudflareSaasHostingProvider)
  })
  it('un comercio puede quedarse en Vercel aunque el global sea Cloudflare', () => {
    process.env.HOSTING_PROVIDER = 'cloudflare'
    expect(getHostingProvider({ hosting_provider: 'vercel' })).toBeInstanceOf(VercelHostingProvider)
  })
  it('el host dedicado manda sobre todo', () => {
    expect(getHostingProvider({ dedicated_host_ip: '203.0.113.10', hosting_provider: 'cloudflare' })).toBeInstanceOf(ManualHostingProvider)
  })
})
