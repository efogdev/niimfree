import { NiimbotPacket } from './packet'
import { WebBluetoothTransport } from './transport'
import { PrinterModel, MODEL_CONFIGS } from '../types'

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

const REQ = {
  GET_INFO: 0x40,
  GET_RFID: 0x1a,
  HEARTBEAT: 0xdc,
  SET_LABEL_TYPE: 0x23,
  SET_LABEL_DENSITY: 0x21,
  START_PRINT: 0x01,
  END_PRINT: 0xf3,
  START_PAGE_PRINT: 0x03,
  END_PAGE_PRINT: 0xe3,
  ALLOW_PRINT_CLEAR: 0x20,
  SET_DIMENSION: 0x13,
  SET_QUANTITY: 0x15,
  GET_PRINT_STATUS: 0xa3,
} as const

export interface PrintStatus {
  finished: boolean
  progress: number
  error: boolean
}

export interface RfidInfo {
  uuid: string
  barcode: string
  serial: string
  usedLen?: number
  totalLen?: number
  labelType?: number
}

export class PrinterClient {
  constructor(private readonly transport: WebBluetoothTransport) {}

  /**
   * Send a request packet and poll for the matching response type.
   * respoffset: response type = reqcode + respoffset (default 1).
   */
  private async transceive(
    reqcode: number,
    data: Uint8Array,
    respoffset = 1,
  ): Promise<NiimbotPacket | null> {
    const respcode = reqcode + respoffset
    const pkt = new NiimbotPacket(reqcode, data)
    await this.transport.write(pkt.toBytes())

    for (let i = 0; i < 6; i++) {
      await sleep(100)
      const found = this.transport.buffer.findAndRemove(respcode)
      if (found) return found
    }
    return null
  }

  async getRfid(model: PrinterModel): Promise<RfidInfo | null> {
    const pkt = await this.transceive(REQ.GET_RFID, new Uint8Array([0x01]))
    if (!pkt) return null
    const d = pkt.data
    if (d[0] === 0) return null

    const uuid = Array.from(d.slice(0, 8))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('')
    let idx = 8

    const barcodeLen = d[idx++]
    const barcode = new TextDecoder().decode(d.slice(idx, idx + barcodeLen))
    idx += barcodeLen

    const serialLen = d[idx++]
    const serial = new TextDecoder().decode(d.slice(idx, idx + serialLen))
    idx += serialLen

    if (model === 'b1-pro' || d.length - idx < 5) {
      return { uuid, barcode, serial }
    }

    const view = new DataView(d.buffer, d.byteOffset + idx)
    return {
      uuid,
      barcode,
      serial,
      totalLen: view.getUint16(0),
      usedLen: view.getUint16(2),
      labelType: view.getUint8(4),
    }
  }

  async setLabelType(n: number): Promise<boolean> {
    const pkt = await this.transceive(REQ.SET_LABEL_TYPE, new Uint8Array([n]), 16)
    return pkt ? Boolean(pkt.data[0]) : false
  }

  async setLabelDensity(n: number): Promise<boolean> {
    const pkt = await this.transceive(REQ.SET_LABEL_DENSITY, new Uint8Array([n]), 16)
    return pkt ? Boolean(pkt.data[0]) : false
  }

  async startPrint(): Promise<boolean> {
    const pkt = await this.transceive(REQ.START_PRINT, new Uint8Array([0x01]))
    return pkt ? Boolean(pkt.data[0]) : false
  }

  async endPrint(): Promise<boolean> {
    const pkt = await this.transceive(REQ.END_PRINT, new Uint8Array([0x01]))
    return pkt ? Boolean(pkt.data[0]) : false
  }

  async startPagePrint(): Promise<boolean> {
    const pkt = await this.transceive(REQ.START_PAGE_PRINT, new Uint8Array([0x01]))
    return pkt ? Boolean(pkt.data[0]) : false
  }

  async endPagePrint(): Promise<boolean> {
    const pkt = await this.transceive(REQ.END_PAGE_PRINT, new Uint8Array([0x01]))
    return pkt ? Boolean(pkt.data[0]) : false
  }

  async allowPrintClear(): Promise<boolean> {
    const pkt = await this.transceive(REQ.ALLOW_PRINT_CLEAR, new Uint8Array([0x01]), 16)
    return pkt ? Boolean(pkt.data[0]) : false
  }

  /**
   * dim1 = image height, dim2 = image width (matching Python's set_dimension call order).
   */
  async setDimension(dim1: number, dim2: number): Promise<boolean> {
    const data = new Uint8Array(6)
    const view = new DataView(data.buffer)
    view.setUint16(0, dim1)
    view.setUint16(2, dim2)
    view.setUint16(4, 1)
    const pkt = await this.transceive(REQ.SET_DIMENSION, data)
    return pkt ? Boolean(pkt.data[0]) : false
  }

  async setQuantity(n: number): Promise<boolean> {
    const data = new Uint8Array(2)
    new DataView(data.buffer).setUint16(0, n)
    const pkt = await this.transceive(REQ.SET_QUANTITY, data)
    return pkt ? Boolean(pkt.data[0]) : false
  }

  async getPrintStatus(): Promise<PrintStatus> {
    const pkt = await this.transceive(REQ.GET_PRINT_STATUS, new Uint8Array([0x01]), 16)
    if (!pkt) return { finished: false, progress: 0, error: false }
    return {
      finished: pkt.data.length > 1 ? Boolean(pkt.data[1]) : false,
      progress: pkt.data.length > 2 ? pkt.data[2] : 0,
      error: pkt.data.length > 6 ? Boolean(pkt.data[6]) : false,
    }
  }

  /** Encode canvas rows as Niimbot image packets (0x85). Dark pixels = ink. */
  private *encodeImage(canvas: HTMLCanvasElement): Generator<NiimbotPacket> {
    const ctx = canvas.getContext('2d')!
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)

    for (let y = 0; y < height; y++) {
      const rowBytes = new Uint8Array(Math.ceil(width / 8))

      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
        if (gray < 128) {
          // dark pixel → print
          rowBytes[Math.floor(x / 8)] |= 0x80 >> (x % 8)
        }
      }

      // Header: big-endian row index (2 bytes) + 3 zero bytes + 0x01
      const header = new Uint8Array([
        (y >> 8) & 0xff, y & 0xff,
        0, 0, 0,
        1,
      ])
      const pktData = new Uint8Array(6 + rowBytes.length)
      pktData.set(header)
      pktData.set(rowBytes, 6)
      yield new NiimbotPacket(0x85, pktData)
    }
  }

  async printImage(
    canvas: HTMLCanvasElement,
    model: PrinterModel,
    density: number,
    log: (msg: string) => void,
  ): Promise<void> {
    const config = MODEL_CONFIGS[model]

    log('Checking for label (RFID)…')
    let rfid = await this.getRfid(model)
    let attempts = 0
    while (!rfid) {
      if (++attempts > 50) throw new Error('No label detected after 5 s — insert a label and try again')
      await sleep(100)
      rfid = await this.getRfid(model)
    }
    log(`Label found: barcode=${rfid.barcode}`)

    await this.setLabelDensity(density)
    await this.setLabelType(1)
    await this.startPrint()

    if (config.needsAllowPrintClear) await this.allowPrintClear()

    await this.startPagePrint()
    // Python call: set_dimension(image.height, image.width)
    await this.setDimension(canvas.height, canvas.width)
    if (config.needsSetQuantity) await this.setQuantity(1)

    log(`Sending ${canvas.height} rows…`)
    let rowsSent = 0
    for (const pkt of this.encodeImage(canvas)) {
      await this.transport.write(pkt.toBytes())
      rowsSent++
      if (rowsSent % 20 === 0) {
        log(`  ${rowsSent}/${canvas.height} rows (${Math.round((rowsSent / canvas.height) * 100)}%)`)
      }
    }
    log('Image data sent — waiting for print…')

    await this.endPagePrint()

    // Wait for printing to start (printer transitions away from idle/finished state)
    for (let i = 0; i < 40; i++) {
      await sleep(200)
      const status = await this.getPrintStatus()
      if (status.error) throw new Error('Printer reported a hardware error')
      if (!status.finished) break
    }

    // Poll until finished
    for (let i = 0; i < 120; i++) {
      await sleep(500)
      const status = await this.getPrintStatus()
      if (status.error) throw new Error('Printer reported a hardware error')
      if (status.finished) break
      if (i % 4 === 0) log(`  Printing… ${status.progress}%`)
    }

    // end_print with retries
    for (let i = 0; i < 20; i++) {
      if (await this.endPrint()) break
      await sleep(100)
    }
  }
}
