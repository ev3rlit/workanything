declare module "wav-encoder" {
  export function encode(
    input: { sampleRate: number; channelData: Float32Array[] },
    options?: { bitDepth?: 16 | 24; float?: boolean },
  ): Promise<ArrayBuffer>;
}
