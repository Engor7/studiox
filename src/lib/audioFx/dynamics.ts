/// Компрессор и лимитер: описания параметров, узлы — процессоры из dynamics.worklet.ts.
import { LOOKAHEAD, type AudioFxDef } from './types'

const workletNode = (ctx: BaseAudioContext, name: string) =>
  new AudioWorkletNode(ctx, name, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' })

const param = (node: AudioWorkletNode, name: string) => node.parameters.get(name)!

export const compressor: AudioFxDef = {
  type: 'a-comp',
  name: 'Компрессор',
  worklet: true,
  params: [
    { key: 'threshold', label: 'Порог', type: 'number', min: -60, max: 0, step: 0.1, digits: 1, unit: ' дБ', def: -20 },
    { key: 'ratio', label: 'Сжатие', type: 'number', min: 1, max: 20, step: 0.05, digits: 1, unit: ':1', def: 4 },
    { key: 'attack', label: 'Атака', type: 'number', min: 0.1, max: 200, step: 0.1, digits: 1, unit: ' мс', def: 10 },
    { key: 'release', label: 'Отпускание', type: 'number', min: 10, max: 2000, step: 1, digits: 0, unit: ' мс', def: 150 },
    { key: 'makeup', label: 'Компенсация', type: 'number', min: 0, max: 24, step: 0.1, digits: 1, unit: ' дБ', def: 0 },
  ],
  build(ctx) {
    const node = workletNode(ctx, 'studiox-compressor')
    const ms = (v: number) => v / 1000
    return {
      input: node,
      output: node,
      nodes: [node],
      bindings: [
        { key: 'threshold', param: param(node, 'threshold') },
        { key: 'ratio', param: param(node, 'ratio') },
        { key: 'attack', param: param(node, 'attack'), map: ms },
        { key: 'release', param: param(node, 'release'), map: ms },
        { key: 'makeup', param: param(node, 'makeup') },
      ],
    }
  },
}

export const limiter: AudioFxDef = {
  type: 'a-limit',
  name: 'Усиление и лимитер',
  worklet: true,
  params: [
    { key: 'gain', label: 'Усиление', type: 'number', min: 0, max: 24, step: 0.1, digits: 1, unit: ' дБ', def: 0 },
    { key: 'ceiling', label: 'Потолок', type: 'number', min: -24, max: 0, step: 0.1, digits: 1, unit: ' дБ', def: -1 },
  ],
  tail: () => LOOKAHEAD * 2,
  build(ctx) {
    const node = workletNode(ctx, 'studiox-limiter')
    return { input: node, output: node, nodes: [node], bindings: [{ key: 'gain', param: param(node, 'gain') }, { key: 'ceiling', param: param(node, 'ceiling') }] }
  },
}
