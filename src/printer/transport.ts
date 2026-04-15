import { NiimbotPacket } from './packet'

const SERVICE_UUID = 'e7810a71-73ae-499d-8c15-faa9aef0c3f2'
const CHAR_UUID    = 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f'  // NOTIFY + WRITE_NO_RESPONSE

export class PacketBuffer {
  private raw: number[] = []
  private packets: NiimbotPacket[] = []

  push(bytes: Uint8Array): void {
    for (const b of bytes) this.raw.push(b)
    this.process()
  }

  private process(): void {
    while (this.raw.length >= 7) {
      let start = -1
      for (let i = 0; i < this.raw.length - 1; i++) {
        if (this.raw[i] === 0x55 && this.raw[i + 1] === 0x55) { start = i; break }
      }
      if (start < 0) { this.raw = []; break }
      if (start > 0) this.raw.splice(0, start)
      if (this.raw.length < 4) break

      const pktLen = this.raw[3] + 7
      if (this.raw.length < pktLen) break

      const pktBytes = new Uint8Array(this.raw.splice(0, pktLen))
      try {
        this.packets.push(NiimbotPacket.fromBytes(pktBytes))
      } catch {
        this.raw.unshift(...Array.from(pktBytes.slice(1)))
      }
    }
  }

  findAndRemove(type: number): NiimbotPacket | null {
    const idx = this.packets.findIndex(p => p.type === type)
    if (idx < 0) return null
    return this.packets.splice(idx, 1)[0]
  }

  clear(): void { this.raw = []; this.packets = [] }
}

export class WebBluetoothTransport {
  private device: BluetoothDevice | null = null
  private server: BluetoothRemoteGATTServer | null = null
  private char: BluetoothRemoteGATTCharacteristic | null = null
  readonly buffer = new PacketBuffer()

  get connected(): boolean { return this.server?.connected ?? false }

  async connect(acceptAll = false, onDisconnect?: () => void): Promise<string> {
    this.device = await navigator.bluetooth.requestDevice(
      acceptAll
        ? { acceptAllDevices: true, optionalServices: [SERVICE_UUID] }
        : { filters: [{ services: [SERVICE_UUID] }] }
    )

    if (onDisconnect) {
      this.device.addEventListener('gattserverdisconnected', onDisconnect)
    }

    this.server = await this.device.gatt!.connect()
    const service = await this.server.getPrimaryService(SERVICE_UUID)
    this.char = await service.getCharacteristic(CHAR_UUID)

    await this.char.startNotifications()
    this.char.addEventListener('characteristicvaluechanged', (event: Event) => {
      const value = (event.target as BluetoothRemoteGATTCharacteristic).value!
      this.buffer.push(new Uint8Array(value.buffer))
    })

    return this.device.name ?? 'Unknown'
  }

  async disconnect(): Promise<void> {
    this.buffer.clear()
    if (this.server?.connected) this.server.disconnect()
    this.device = null
    this.server = null
    this.char = null
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.char) throw new Error('Not connected')
    const CHUNK = 512
    for (let i = 0; i < data.length; i += CHUNK) {
      await this.char.writeValueWithoutResponse(data.slice(i, i + CHUNK))
    }
  }
}
