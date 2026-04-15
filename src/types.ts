export type PrinterModel = 'b1' | 'b1-pro' | 'n1'
export type Rotation = 0 | 90 | 180 | 270

export interface ModelConfig {
  name: string
  maxWidth: number
  defaultHeight: number
  maxDensity: number
  needsAllowPrintClear: boolean
  needsSetQuantity: boolean
}

export const MODEL_CONFIGS: Record<PrinterModel, ModelConfig> = {
  'b1': {
    name: 'B1',
    maxWidth: 384,
    defaultHeight: 240,
    maxDensity: 5,
    needsAllowPrintClear: true,
    needsSetQuantity: true,
  },
  'b1-pro': {
    name: 'B1 Pro',
    maxWidth: 568,
    defaultHeight: 240,
    maxDensity: 5,
    needsAllowPrintClear: true,
    needsSetQuantity: true,
  },
  'n1': {
    name: 'N1',
    maxWidth: 100,
    defaultHeight: 268,
    maxDensity: 3,
    needsAllowPrintClear: true,
    needsSetQuantity: true,
  },
}
