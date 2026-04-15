export class NiimbotPacket {
  readonly type: number
  readonly data: Uint8Array

  constructor(type: number, data: Uint8Array | number[]) {
    this.type = type
    this.data = data instanceof Uint8Array ? data : new Uint8Array(data)
  }

  static fromBytes(pkt: Uint8Array): NiimbotPacket {
    if (pkt[0] !== 0x55 || pkt[1] !== 0x55)
      throw new Error('Invalid packet: bad start bytes')
    if (pkt[pkt.length - 1] !== 0xaa || pkt[pkt.length - 2] !== 0xaa)
      throw new Error('Invalid packet: bad end bytes')
    const type = pkt[2]
    const len = pkt[3]
    if (pkt.length < len + 7) throw new Error('Invalid packet: too short')
    const data = pkt.slice(4, 4 + len)

    let checksum = type ^ len
    for (const b of data) checksum ^= b
    if (checksum !== pkt[4 + len]) throw new Error('Invalid packet: checksum mismatch')

    return new NiimbotPacket(type, data)
  }

  toBytes(): Uint8Array {
    let checksum = this.type ^ this.data.length
    for (const b of this.data) checksum ^= b

    const out = new Uint8Array(7 + this.data.length)
    out[0] = 0x55
    out[1] = 0x55
    out[2] = this.type
    out[3] = this.data.length
    out.set(this.data, 4)
    out[4 + this.data.length] = checksum
    out[5 + this.data.length] = 0xaa
    out[6 + this.data.length] = 0xaa
    return out
  }

  toString(): string {
    const hex = Array.from(this.data)
      .map(b => b.toString(16).padStart(2, '0'))
      .join(' ')
    return `NiimbotPacket(type=0x${this.type.toString(16).padStart(2, '0')}, data=[${hex}])`
  }
}
