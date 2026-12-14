declare module 'jsbarcode' {
  function JsBarcode(target: SVGElement | HTMLCanvasElement | HTMLImageElement | string, text: string, options?: Record<string, unknown>): void;
  export = JsBarcode;
}
