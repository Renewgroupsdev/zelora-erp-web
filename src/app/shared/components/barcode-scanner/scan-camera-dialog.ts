import { Component, ElementRef, OnDestroy, inject, signal, viewChild } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { ScanHandler, ScanOutcome, scanFeedback } from './scan-match';

export interface ScanCameraData {
  title: string;
  /** Called for every code read; the camera stays open so several items can be scanned in a row. */
  handler: ScanHandler;
}

/** One code reader over the video: the browser's own BarcodeDetector when it has one, else ZXing. */
export interface FrameReader {
  read(video: HTMLVideoElement, canvas: HTMLCanvasElement): Promise<string | null>;
}

/** Same code again within this time is ignored (the camera sees it on every frame). */
const REPEAT_MS = 2000;
const FRAME_MS = 180;
const NATIVE_FORMATS = ['qr_code', 'code_128', 'code_39', 'code_93', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'codabar', 'data_matrix'];

/**
 * Camera barcode + QR code scanner (phones, tablets, laptops with a webcam). Opens the back camera, reads 1D barcodes
 * (Code 128 / 39 / 93, EAN-13 / 8, UPC, ITF, Codabar) and QR / Data Matrix codes, and hands each one to the form.
 * The camera needs HTTPS (or localhost).
 */
@Component({
  selector: 'app-scan-camera-dialog',
  standalone: true,
  imports: [MatDialogModule],
  templateUrl: './scan-camera-dialog.html',
  styleUrls: ['../../styles/erp-dialog.scss', './scan-camera-dialog.scss'],
})
export class ScanCameraDialog implements OnDestroy {
  private readonly dialogRef = inject(MatDialogRef<ScanCameraDialog>);
  readonly data = inject<ScanCameraData>(MAT_DIALOG_DATA);

  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  private readonly canvas = document.createElement('canvas');

  readonly status = signal<'starting' | 'scanning' | 'error'>('starting');
  readonly error = signal('');
  readonly last = signal<(ScanOutcome & { value: string }) | null>(null);
  readonly count = signal(0);
  readonly cameras = signal<MediaDeviceInfo[]>([]);

  private stream: MediaStream | null = null;
  private reader: FrameReader | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private deviceId: string | null = null;
  private lastValue = '';
  private lastAt = 0;
  private busy = false;
  private destroyed = false;

  constructor() {
    setTimeout(() => void this.start());
  }

  async start(): Promise<void> {
    this.stop();
    this.status.set('starting');
    this.error.set('');
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      return this.fail('The camera works only on a secure (https) address. Use the barcode scanner gun or type the code instead.');
    }
    try {
      this.reader ??= await createReader();
      const video: MediaTrackConstraints = this.deviceId
        ? { deviceId: { exact: this.deviceId } }
        : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };
      this.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      if (this.destroyed) return this.stop();
      const el = this.video().nativeElement;
      el.srcObject = this.stream;
      await el.play();
      this.deviceId = this.stream.getVideoTracks()[0]?.getSettings().deviceId ?? this.deviceId;
      // Labels / device list are filled only after permission is granted.
      const devices = await navigator.mediaDevices.enumerateDevices();
      this.cameras.set(devices.filter(d => d.kind === 'videoinput'));
      this.status.set('scanning');
      this.loop();
    } catch (e) {
      const name = (e as { name?: string })?.name;
      this.fail(name === 'NotAllowedError' ? 'Camera permission was denied. Allow the camera for this site in the browser settings and try again.'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'No camera found on this device.'
        : name === 'NotReadableError' ? 'The camera is in use by another app. Close it and try again.'
        : 'Could not start the camera.');
    }
  }

  /** Next camera (front / back / external webcam). */
  switchCamera(): void {
    const list = this.cameras();
    if (list.length < 2) return;
    const at = list.findIndex(d => d.deviceId === this.deviceId);
    this.deviceId = list[(at + 1) % list.length].deviceId;
    void this.start();
  }

  private loop(): void {
    this.timer = setTimeout(async () => {
      if (this.destroyed || !this.stream) return;
      if (!this.busy) {
        this.busy = true;
        try {
          const value = await this.reader!.read(this.video().nativeElement, this.canvas);
          if (value) await this.found(value);
        } catch { /* a frame that cannot be read */ }
        this.busy = false;
      }
      this.loop();
    }, FRAME_MS);
  }

  private async found(value: string): Promise<void> {
    const now = Date.now();
    if (value === this.lastValue && now - this.lastAt < REPEAT_MS) return;
    this.lastValue = value;
    this.lastAt = now;
    const outcome = await this.data.handler(value);
    scanFeedback(outcome.ok);
    if (outcome.ok) this.count.update(c => c + 1);
    this.last.set({ ...outcome, value });
  }

  private fail(message: string): void {
    this.stop();
    this.status.set('error');
    this.error.set(message);
  }

  private stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
  }

  close(): void {
    this.dialogRef.close(this.count());
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.stop();
  }
}

/** Native BarcodeDetector (Chrome / Edge on Android, macOS) when it can read QR codes, else ZXing (loaded only when needed). */
export async function createReader(): Promise<FrameReader> {
  const Native = (window as unknown as { BarcodeDetector?: any }).BarcodeDetector;
  if (Native) {
    try {
      const supported: string[] = await Native.getSupportedFormats();
      const formats = NATIVE_FORMATS.filter(f => supported.includes(f));
      if (formats.includes('qr_code') && formats.includes('code_128')) {
        const detector = new Native({ formats });
        return {
          async read(video) {
            if (video.readyState < 2) return null;
            const codes: { rawValue: string }[] = await detector.detect(video);
            return codes.find(c => c.rawValue)?.rawValue ?? null;
          },
        };
      }
    } catch { /* fall back to ZXing */ }
  }

  const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
  const hints = new Map<any, any>([
    [DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.QR_CODE, BarcodeFormat.DATA_MATRIX, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.CODE_93,
      BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.ITF, BarcodeFormat.CODABAR,
    ]],
    [DecodeHintType.TRY_HARDER, true],
  ]);
  const zxing = new BrowserMultiFormatReader(hints);
  return {
    async read(video, canvas) {
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (video.readyState < 2 || !w || !h) return null;
      // Read at most 960 px wide: plenty for a code held in front of the camera, and fast on phones.
      const scale = Math.min(1, 960 / w);
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      canvas.getContext('2d', { willReadFrequently: true })!.drawImage(video, 0, 0, canvas.width, canvas.height);
      try {
        return zxing.decodeFromCanvas(canvas).getText();
      } catch {
        return null; // nothing in this frame
      }
    },
  };
}
