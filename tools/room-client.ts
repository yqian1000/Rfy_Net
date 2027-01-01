import { Client } from '@colyseus/sdk'
import type { RoomMessage, TableInfo } from '@rfy/contracts'
import type { snapshot } from '../server/src/match.ts'
type State = { table:TableInfo; seat: number; game: ReturnType<typeof snapshot>; requestId: string }
type Ticket = Parameters<Client['consumeSeatReservation']>[0]
import { randomUUID } from 'node:crypto'

export async function connect(
  api: (path: string, body: { code: string }) => Promise<Ticket>,
  origin: string,
  code: string,
) {
  const reservation = await api('rooms/join', { code })
  const room = await new Client(origin).consumeSeatReservation(reservation)
  const jobs = new Map<string, (v: State | { message: string }) => void>()
  let latest: State
  const peer = {
    room,
    get state() {
      return latest
    },
    send(op: RoomMessage['op'], params: Partial<RoomMessage> = {}, requestId: string = randomUUID()) {
      return new Promise<State>((resolve, reject) => {
        const timer = setTimeout(() => {
          jobs.delete(requestId)
          reject(Error('timeout ' + op))
        }, 4000)
        jobs.set(requestId, (v) => {
          clearTimeout(timer)
          jobs.delete(requestId)
          if ('message' in v) reject(Error(v.message))
          else resolve(v)
        })
        room.send('command', { op, ...params, requestId })
      })
    },
  }
  room.onMessage('state', (data) => {
    latest = data
    jobs.get(data.requestId)?.(data)
  })
  room.onMessage('failure', (data) => jobs.get(data.requestId)?.(data))
  await peer.send('sync')
  return peer
}
