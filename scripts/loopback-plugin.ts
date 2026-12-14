/// localhost на Mac разрешается и в ::1, и в 127.0.0.1. Vite слушает только первый адрес.
/// Второй сокет передаёт соединение тому же HTTP-серверу, в том числе при переходе на WebSocket.
import { createServer, type Socket } from 'node:net'
import type { Plugin } from 'vite'

export function loopbackPlugin(): Plugin {
  return {
    name: 'studiox-loopback',
    apply: 'serve',
    configureServer(server) {
      const http = server.httpServer
      if (!http || server.config.server.host !== 'localhost') return
      http.once('listening', () => {
        const address = http.address()
        if (!address || typeof address === 'string') return
        const host = address.address === '::1' ? '127.0.0.1' : address.address === '127.0.0.1' ? '::1' : null
        if (!host) return
        const sockets = new Set<Socket>()
        const other = createServer(socket => {
          sockets.add(socket)
          socket.once('close', () => sockets.delete(socket))
          http.emit('connection', socket)
        })
        other.on('error', error => server.config.logger.warn(`StudioX: второй адрес ${host} недоступен. ${error.message}`))
        other.listen(address.port, host)
        http.once('close', () => {
          other.close()
          for (const socket of sockets) socket.destroy()
        })
      })
    },
  }
}
