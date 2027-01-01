<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { Banner, Card, SegmentedToggle, StatusPill, StatusText, type SegmentedOption } from '@frc2064/ui';
  import jsQR from 'jsqr';
  import { Camera, CameraOff, Check, RotateCcw, ScanBarcode } from 'lucide-svelte';
  import { QrChunkAssembler } from '../lib/qr';

  interface Props<T = unknown> {
    defaultMode?: 'barcode' | 'camera';
    allowBarcode?: boolean;
    oncomplete: (payload: T) => void | Promise<void>;
  }

  let { defaultMode = 'barcode', allowBarcode = true, oncomplete }: Props = $props();

  let mode = $state<'barcode' | 'camera'>('barcode');
  let barcodeInput = $state('');
  let inputEl = $state<HTMLInputElement | null>(null);

  const assembler = new QrChunkAssembler();
  let transferId = $state('');
  let receivedCount = $state(0);
  let totalCount = $state(0);
  let receivedSet = $state<Set<number>>(new Set());
  let lastError = $state('');
  let lastScanAt = $state('');

  // Camera state
  let videoEl = $state<HTMLVideoElement | null>(null);
  let cameraActive = $state(false);
  let cameraError = $state('');
  let cameraGeneration = 0;
  let stream: MediaStream | null = null;
  let rafHandle: number | null = null;
  let lastDecodedRaw = '';
  let lastDecodedTime = 0;

  const modeOptions = $derived<SegmentedOption[]>(
    allowBarcode
      ? [
          { value: 'barcode', label: 'USB barcode scanner', icon: ScanBarcode },
          { value: 'camera', label: 'Webcam / camera', icon: Camera },
        ]
      : [{ value: 'camera', label: 'Camera scanner', icon: Camera }],
  );

  onMount(() => {
    mode = allowBarcode ? defaultMode : 'camera';
    if (mode === 'barcode') {
      setTimeout(() => inputEl?.focus(), 60);
    } else {
      void startCamera();
    }
  });

  onDestroy(() => {
    stopCamera();
  });

  function syncProgress() {
    const p = assembler.progress;
    transferId = p.transferId;
    receivedCount = p.received;
    totalCount = p.total;
    receivedSet = p.receivedSet;
  }

  function resetAssembler() {
    assembler.reset();
    syncProgress();
    lastError = '';
  }

  async function processScannedString(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    lastError = '';
    const res = assembler.accept(trimmed);
    syncProgress();
    lastScanAt = new Date().toLocaleTimeString();

    if (res.status === 'error') {
      lastError = res.error ?? 'Unrecognized QR code';
      return;
    }
    if (res.status === 'complete' && res.payload !== undefined) {
      await oncomplete(res.payload);
      syncProgress();
    }
  }

  function handleBarcodeKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = barcodeInput;
      barcodeInput = '';
      void processScannedString(val);
    }
  }

  function handleModeChange(next: string) {
    const target = next === 'camera' ? 'camera' : 'barcode';
    mode = target;
    lastError = '';
    if (target === 'camera') {
      void startCamera();
    } else {
      stopCamera();
      setTimeout(() => inputEl?.focus(), 60);
    }
  }

  async function startCamera() {
    stopCamera();
    const generation = cameraGeneration;
    cameraError = '';
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      cameraError = 'Camera access requires HTTPS or localhost (http://127.0.0.1:5808).';
      return;
    }
    try {
      const acquired = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (generation !== cameraGeneration) {
        for (const track of acquired.getTracks()) track.stop();
        return;
      }
      stream = acquired;
      await tick();
      if (generation !== cameraGeneration) return;
      if (!videoEl) {
        stopCamera();
        return;
      }
      videoEl.srcObject = acquired;
      await videoEl.play();
      if (generation !== cameraGeneration) return;
      cameraActive = true;
      startDecodeLoop(generation);
    } catch (err) {
      if (generation !== cameraGeneration) return;
      stopCamera();
      cameraError = err instanceof Error ? err.message : 'Unable to access camera';
    }
  }

  function stopCamera() {
    cameraGeneration++;
    if (rafHandle !== null) {
      cancelAnimationFrame(rafHandle);
      rafHandle = null;
    }
    if (videoEl) videoEl.srcObject = null;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    cameraActive = false;
  }

  function startDecodeLoop(generation: number) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let lastTick = 0;

    type NativeDetector = { detect: (src: ImageBitmapSource) => Promise<Array<{ rawValue: string }>> };
    const DetectorCtor = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => NativeDetector })
      .BarcodeDetector;
    let detector: NativeDetector | null = null;
    try {
      if (DetectorCtor) detector = new DetectorCtor({ formats: ['qr_code'] });
    } catch {
      detector = null;
    }

    const tick = async (ts: number) => {
      if (generation !== cameraGeneration || !cameraActive || !videoEl) return;
      if (ts - lastTick >= 140 && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
        lastTick = ts;
        let decoded = '';
        try {
          if (detector) {
            const hits = await detector.detect(videoEl);
            if (hits.length > 0 && hits[0].rawValue) decoded = hits[0].rawValue;
          } else if (ctx) {
            canvas.width = videoEl.videoWidth;
            canvas.height = videoEl.videoHeight;
            ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
            if (hit?.data) decoded = hit.data;
          }
        } catch {
          // ignore transient frame errors
        }
        if (generation !== cameraGeneration) return;
        if (decoded) {
          const now = Date.now();
          if (decoded !== lastDecodedRaw || now - lastDecodedTime > 1200) {
            lastDecodedRaw = decoded;
            lastDecodedTime = now;
            void processScannedString(decoded);
          }
        }
      }
      if (generation === cameraGeneration) rafHandle = requestAnimationFrame(tick);
    };
    rafHandle = requestAnimationFrame(tick);
  }
</script>

<div class="space-y-4">
  {#if allowBarcode}
    <SegmentedToggle
      options={modeOptions}
      value={mode}
      onchange={handleModeChange}
      responsive
      ariaLabel="QR scanner input mode"
    />
  {/if}

  {#if mode === 'barcode'}
    <Card variant="recessed" class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <ScanBarcode size={18} style="color: var(--color-primary)" />
          <span class="type-title">USB 2D barcode scanner ready</span>
        </div>
        <StatusText label="Auto-capture active" tone="success" mode="inline" />
      </div>
      <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
        Click inside the capture box (or leave it focused) and squeeze your handheld 2D QR scanner. Each scan submits automatically on Enter.
      </p>
      <div class="flex items-center gap-2">
        <input
          bind:this={inputEl}
          bind:value={barcodeInput}
          onkeydown={handleBarcodeKeydown}
          type="text"
          autocomplete="off"
          spellcheck="false"
          placeholder="Ready for scanner burst (BRM1:...) or paste payload and press Enter"
          class="text-input type-mono w-full"
        />
        <button
          type="button"
          class="btn btn-tonal shrink-0"
          onclick={() => {
            const val = barcodeInput;
            barcodeInput = '';
            void processScannedString(val);
            inputEl?.focus();
          }}
        >
          Submit
        </button>
      </div>
    </Card>
  {:else}
    <Card variant="recessed" class="space-y-3">
      {#if cameraError}
        <Banner tone="warning" title="Camera unavailable">
          {cameraError}
        </Banner>
      {:else}
        <div class="relative overflow-hidden rounded-[16px]" style="background: var(--color-surface-container-lowest)">
          <!-- svelte-ignore a11y_media_has_caption -->
          <video
            bind:this={videoEl}
            playsinline
            muted
            class="w-full max-h-[340px] object-cover block"
          ></video>
        </div>
        <div class="flex items-center justify-between gap-2">
          <span class="type-body-sm" style="color: var(--color-on-surface-variant)">
            Hold the scout phone QR code steady in view. Multi-frame QR transfers assemble automatically in any order.
          </span>
          <button
            type="button"
            class="btn btn-secondary shrink-0"
            onclick={() => (cameraActive ? stopCamera() : startCamera())}
          >
            {#if cameraActive}
              <CameraOff size={15} />
              <span>Pause</span>
            {:else}
              <Camera size={15} />
              <span>Resume</span>
            {/if}
          </button>
        </div>
      {/if}
    </Card>
  {/if}

  <!-- Multi-chunk progress indicator -->
  {#if totalCount > 1}
    <Card class="space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <span class="type-title type-num">
          Multi-frame transfer <span class="type-mono">{transferId}</span> · {receivedCount} / {totalCount} scanned
        </span>
        <button type="button" class="btn btn-text" onclick={resetAssembler}>
          <RotateCcw size={14} />
          <span>Reset</span>
        </button>
      </div>
      <div class="flex flex-wrap gap-1.5">
        {#each Array.from({ length: totalCount }, (_, i) => i + 1) as idx (idx)}
          <StatusPill tone={receivedSet.has(idx) ? 'success' : 'neutral'} size="sm">
            {#if receivedSet.has(idx)}
              <Check size={12} aria-hidden="true" />
            {/if}
            <span class="type-num">{idx}/{totalCount}</span>
          </StatusPill>
        {/each}
      </div>
    </Card>
  {/if}

  {#if lastError}
    <Banner tone="error" title="Scan error">
      {lastError}
    </Banner>
  {:else if lastScanAt && totalCount === 0}
    <p class="type-body-sm type-num" style="color: var(--color-on-surface-subtle)">
      Last scan captured at {lastScanAt}
    </p>
  {/if}
</div>
