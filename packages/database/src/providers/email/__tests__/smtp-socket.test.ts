/**
 * @jest-environment node
 *
 * HU-175 · Cliente SMTP real (node:net) contra un servidor local mínimo:
 * respuestas multilínea, AUTH LOGIN y entrega del mensaje.
 */
import * as net from 'node:net'
import { sendSmtp } from '../SmtpProvider'

function startServer(): Promise<{ port: number; received: string[]; close: () => void }> {
  const received: string[] = []
  const server = net.createServer((sock) => {
    sock.setEncoding('utf8')
    let inData = false
    let buf = ''
    sock.write('220 local ESMTP\r\n')
    sock.on('data', (chunk: string) => {
      buf += chunk
      let i
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2)
        if (inData) {
          if (line === '.') { inData = false; sock.write('250 2.0.0 queued\r\n') } else received.push(line)
          continue
        }
        received.push(line)
        const cmd = line.split(' ')[0].toUpperCase()
        if (cmd === 'EHLO') sock.write('250-local\r\n250-SIZE 1000000\r\n250 AUTH LOGIN\r\n')
        else if (line === 'AUTH LOGIN') sock.write('334 VXNlcm5hbWU6\r\n')
        else if (cmd === 'MAIL' || cmd === 'RCPT') sock.write('250 ok\r\n')
        else if (cmd === 'DATA') { inData = true; sock.write('354 end with .\r\n') }
        else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end() }
        else if (received.length >= 2 && received[received.length - 2] === 'AUTH LOGIN') sock.write('334 UGFzc3dvcmQ6\r\n')
        else sock.write('235 ok\r\n')
      }
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ port: (server.address() as net.AddressInfo).port, received, close: () => server.close() })
  }))
}

it('entrega un correo por SMTP real (localhost) con AUTH LOGIN y respuestas multilínea', async () => {
  const srv = await startServer()
  try {
    await sendSmtp(
      { host: '127.0.0.1', port: srv.port, security: 'none', username: 'user', password: 'pass', timeoutMs: 3000 },
      { from: 'Tienda <pedidos@mitienda.com>', to: ['a@b.com'], subject: 'Pedido', html: '<p>Hola</p>' },
    )
    expect(srv.received).toContain('MAIL FROM:<pedidos@mitienda.com>')
    expect(srv.received).toContain('RCPT TO:<a@b.com>')
    expect(srv.received).toContain(Buffer.from('user').toString('base64'))
    expect(srv.received.some((l) => l.startsWith('Subject: Pedido'))).toBe(true)
  } finally {
    srv.close()
  }
})
