// The parts of @strudel/webaudio only the sound browser uses.
declare module '@strudel/webaudio' {
  export const soundMap: {
    get(): Record<string, { data?: { type?: string; samples?: unknown; fonts?: string[] } }>;
    listen(fn: () => void): () => void;
  };
}
