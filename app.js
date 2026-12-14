(() => {
  'use strict';

  const CM_PER_INCH = 2.54;
  const Z7II_LONG = 8256;
  const Z7II_SHORT = 5504;
  const STORAGE_KEY = 'wi_photoprint_calc_v1';

  const STANDARD_FRAMES_IN = [
    { w: 5, h: 7, label: '5×7' },
    { w: 8, h: 10, label: '8×10' },
    { w: 11, h: 14, label: '11×14' },
    { w: 12, h: 18, label: '12×18' },
    { w: 13, h: 19, label: '13×19 (ET-8550)' },
    { w: 16, h: 20, label: '16×20' },
    { w: 16, h: 24, label: '16×24' },
    { w: 20, h: 30, label: '20×30' },
    { w: 24, h: 36, label: '24×36' }
  ];

  const DPI_TIERS = [
    { dpi: 360, title: '360 DPI — Epson ET-8550 Native', desc: 'Zero driver resampling (Qimage / Red River)', featured: false },
    { dpi: 300, title: '300 DPI — Gallery / Museum Sharp', desc: 'Standard for close inspection & Lumaprints fine art', featured: true },
    { dpi: 240, title: '240 DPI — Large Fine Art', desc: 'High clarity for 16×20+ prints without upscaling', featured: false },
    { dpi: 150, title: '150 DPI — Wall / Statement Print', desc: 'Clean at normal 3+ ft wall viewing distance', featured: false }
  ];

  const state = {
    unit: 'in', // 'in' | 'cm'
    tab: 'inchesToPixels',
    widthIn: 13,
    heightIn: 19,
    dpi: 300,
    borderIn: 0,
    pxWidth: 8256,
    pxHeight: 5504,
    bannerDismissed: false
  };

  let deferredInstallPrompt = null;
  let swRegistration = null;
  let waitingWorker = null;
  let refreshing = false;
  let toastTimer = null;

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed.unit === 'in' || parsed.unit === 'cm') state.unit = parsed.unit;
      if (parsed.tab === 'inchesToPixels' || parsed.tab === 'resolutionToPrint') state.tab = parsed.tab;
      if (Number(parsed.widthIn) > 0) state.widthIn = Number(parsed.widthIn);
      if (Number(parsed.heightIn) > 0) state.heightIn = Number(parsed.heightIn);
      if (Number(parsed.dpi) >= 36) state.dpi = Number(parsed.dpi);
      if (Number(parsed.borderIn) >= 0) state.borderIn = Number(parsed.borderIn);
      if (Number(parsed.pxWidth) > 0) state.pxWidth = Number(parsed.pxWidth);
      if (Number(parsed.pxHeight) > 0) state.pxHeight = Number(parsed.pxHeight);
      if (typeof parsed.bannerDismissed === 'boolean') state.bannerDismissed = parsed.bannerDismissed;
    } catch (_) {
      // Ignore corrupt storage
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  function fmtNum(val, decimals = 0) {
    return val.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function fmtDim(inches) {
    const val = state.unit === 'cm' ? inches * CM_PER_INCH : inches;
    const rounded = Math.round(val * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(/\.0$/, '');
  }

  function gcd(a, b) {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y !== 0) {
      const t = y;
      y = x % y;
      x = t;
    }
    return x || 1;
  }

  function formatAspectRatio(w, h) {
    if (w <= 0 || h <= 0) return '—';
    const scale = 100;
    const rw = Math.round(w * scale);
    const rh = Math.round(h * scale);
    const d = gcd(rw, rh);
    const sw = rw / d;
    const sh = rh / d;
    const dec = w >= h ? (w / h).toFixed(2) : (h / w).toFixed(2);
    if (sw <= 36 && sh <= 36) {
      return `${sw}:${sh} (${dec}:1)`;
    }
    return w >= h ? `${dec}:1` : `1:${dec}`;
  }

  function showToast(msg) {
    const toast = $('toast');
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove('show');
    }, 2200);
  }

  async function copyText(text, label) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast(`Copied ${label || text}`);
    } catch (_) {
      showToast('Copy failed — copy manually');
    }
  }

  function syncUnitLabels() {
    $('unitToggleText').textContent = state.unit === 'in' ? 'in' : 'cm';
    document.querySelectorAll('.unit-label').forEach((el) => {
      el.textContent = state.unit;
    });

    $('printWidth').value = fmtDim(state.widthIn);
    $('printHeight').value = fmtDim(state.heightIn);
    $('borderInput').value = state.borderIn === 0 ? '0' : fmtDim(state.borderIn);

    document.querySelectorAll('#printPresetGrid .preset-btn').forEach((btn) => {
      const wIn = Number(btn.dataset.w);
      const hIn = Number(btn.dataset.h);
      const sub = btn.querySelector('.sub').textContent;
      const wDisp = state.unit === 'cm' ? Math.round(wIn * CM_PER_INCH * 10) / 10 : wIn;
      const hDisp = state.unit === 'cm' ? Math.round(hIn * CM_PER_INCH * 10) / 10 : hIn;
      btn.innerHTML = `${wDisp} &times; ${hDisp}<span class="sub">${sub}</span>`;
    });
  }

  function updatePrintToPixels() {
    const effWIn = Math.max(0.1, state.widthIn + state.borderIn * 2);
    const effHIn = Math.max(0.1, state.heightIn + state.borderIn * 2);
    const dpi = Math.max(36, Math.round(state.dpi));

    const pxW = Math.round(effWIn * dpi);
    const pxH = Math.round(effHIn * dpi);
    const mp = (pxW * pxH) / 1_000_000;
    const tiffMb = (pxW * pxH * 3) / (1024 * 1024);
    const jpegMb = tiffMb / 5.7;

    $('baseDpiBadge').textContent = `${dpi} DPI`;
    $('customDpi').value = dpi;

    document.querySelectorAll('#dpiPillRow .dpi-pill').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.dpi) === dpi);
    });

    document.querySelectorAll('#printPresetGrid .preset-btn').forEach((btn) => {
      const bw = Number(btn.dataset.w);
      const bh = Number(btn.dataset.h);
      const match =
        (Math.abs(state.widthIn - bw) < 0.05 && Math.abs(state.heightIn - bh) < 0.05) ||
        (Math.abs(state.widthIn - bh) < 0.05 && Math.abs(state.heightIn - bw) < 0.05);
      btn.classList.toggle('active', match);
    });

    const orient = Math.abs(effWIn - effHIn) < 0.01 ? 'Square' : effWIn > effHIn ? 'Landscape' : 'Portrait';
    $('orientationBadge').textContent = orient;

    $('pixelResultMain').textContent = `${fmtNum(pxW)} × ${fmtNum(pxH)} px`;
    const borderNote = state.borderIn > 0 ? ` (incl. ${fmtDim(state.borderIn)} ${state.unit} border)` : '';
    $('pixelResultSub').textContent = `${fmtDim(state.widthIn)} × ${fmtDim(state.heightIn)} ${state.unit}${borderNote} @ ${dpi} DPI`;

    $('copyDimsSpaceBtn').textContent = `Copy ${pxW} × ${pxH}`;
    $('copyDimsSpaceBtn').dataset.copy = `${pxW} × ${pxH}`;
    $('copyDimsXBtn').textContent = `Copy ${pxW}x${pxH}`;
    $('copyDimsXBtn').dataset.copy = `${pxW}x${pxH}`;

    $('metricMp').textContent = `${mp.toFixed(2)} MP`;
    $('metricRatio').textContent = formatAspectRatio(effWIn, effHIn);
    $('metricTiff').textContent = `${tiffMb.toFixed(1)} MB`;
    $('metricJpeg').textContent = `~${jpegMb.toFixed(1)} MB`;

    // Proportional preview box inside max 180x120
    const maxBoxW = 180;
    const maxBoxH = 114;
    const ratio = effWIn / effHIn;
    let drawW = maxBoxW;
    let drawH = drawW / ratio;
    if (drawH > maxBoxH) {
      drawH = maxBoxH;
      drawW = drawH * ratio;
    }
    const mat = $('previewMat');
    mat.style.width = `${Math.max(46, Math.round(drawW))}px`;
    mat.style.height = `${Math.max(46, Math.round(drawH))}px`;
    $('previewLabel').textContent = `${fmtDim(state.widthIn)} × ${fmtDim(state.heightIn)} ${state.unit}`;

    // Nikon Z7 II native resolution check
    const longReq = Math.max(pxW, pxH);
    const shortReq = Math.min(pxW, pxH);
    const callout = $('z7Callout');
    if (longReq <= Z7II_LONG && shortReq <= Z7II_SHORT) {
      callout.className = 'status-callout ok';
      callout.innerHTML = `<span><strong>Nikon Z7 II Native Ready:</strong> Uncropped 45.7 MP RAW (8256 &times; 5504) covers this print with zero upscaling.</span>`;
    } else {
      const scaleNeeded = Math.max(longReq / Z7II_LONG, shortReq / Z7II_SHORT);
      const effectiveDpi = Math.round(dpi / scaleNeeded);
      callout.className = 'status-callout warn';
      callout.innerHTML = `<span><strong>Exceeds Z7 II Native (${effectiveDpi} DPI native):</strong> Requires ${(scaleNeeded * 100 - 100).toFixed(0)}% upscale in Lightroom/Qimage for ${dpi} DPI, or print natively at ~${effectiveDpi} DPI.</span>`;
    }
  }

  function updateResolutionToPrint() {
    const pxW = Math.max(1, Math.round(state.pxWidth));
    const pxH = Math.max(1, Math.round(state.pxHeight));
    const mp = (pxW * pxH) / 1_000_000;

    $('sourceMpBadge').textContent = `${mp.toFixed(1)} MP`;
    $('pxTotalMetric').textContent = `${mp.toFixed(2)} MP`;
    $('pxRatioMetric').textContent = formatAspectRatio(pxW, pxH);
    $('pxOrientBadge').textContent = pxW === pxH ? 'Square' : pxW > pxH ? 'Landscape' : 'Portrait';

    document.querySelectorAll('#resPresetGrid .preset-btn').forEach((btn) => {
      const pw = Number(btn.dataset.pw);
      const ph = Number(btn.dataset.ph);
      const match = (pxW === pw && pxH === ph) || (pxW === ph && pxH === pw);
      btn.classList.toggle('active', match);
    });

    const tierHtml = DPI_TIERS.map((tier) => {
      const wIn = pxW / tier.dpi;
      const hIn = pxH / tier.dpi;
      const primary =
        state.unit === 'in'
          ? `${wIn.toFixed(1)} × ${hIn.toFixed(1)} in`
          : `${(wIn * CM_PER_INCH).toFixed(1)} × ${(hIn * CM_PER_INCH).toFixed(1)} cm`;
      const secondary =
        state.unit === 'in'
          ? `${(wIn * CM_PER_INCH).toFixed(1)} × ${(hIn * CM_PER_INCH).toFixed(1)} cm`
          : `${wIn.toFixed(1)} × ${hIn.toFixed(1)} in`;

      return `
        <div class="tier-card ${tier.featured ? 'featured' : ''}">
          <div class="tier-meta">
            <h4>${tier.title}</h4>
            <p>${tier.desc}</p>
          </div>
          <div class="tier-size">
            <div class="dims">${primary}</div>
            <div class="alt">${secondary}</div>
          </div>
        </div>
      `;
    }).join('');
    $('tierList').innerHTML = tierHtml;

    // Standard frame compatibility at 300 DPI (orientation-independent)
    const longPx = Math.max(pxW, pxH);
    const shortPx = Math.min(pxW, pxH);
    const srcAspect = longPx / shortPx;

    const chipsHtml = STANDARD_FRAMES_IN.map((frame) => {
      const fLong = Math.max(frame.w, frame.h);
      const fShort = Math.min(frame.w, frame.h);
      const reqLong = fLong * 300;
      const reqShort = fShort * 300;
      const fits300 = longPx >= reqLong && shortPx >= reqShort;
      const frameAspect = fLong / fShort;
      const exactAspect = Math.abs(srcAspect - frameAspect) < 0.03;

      if (!fits300) return '';
      const cropNote = exactAspect ? 'No crop' : 'Crop needed';
      return `<span class="fit-chip ${exactAspect ? 'exact' : ''}">${frame.label} &bull; ${cropNote}</span>`;
    }).filter(Boolean).join('');

    $('frameFitList').innerHTML =
      chipsHtml || '<span class="fit-chip">Under 5&times;7 @ 300 DPI — use 240 or 150 DPI tiers</span>';

    const max300Long = longPx / 300;
    const max300Short = shortPx / 300;
    const advice = $('pxAdviceCallout');
    if (max300Long >= 19 && max300Short >= 13) {
      advice.className = 'status-callout ok';
      advice.innerHTML = `<span><strong>Epson ET-8550 &amp; Gallery Ready:</strong> Clears 13&times;19 in at 300 DPI (${max300Short.toFixed(1)}&times;${max300Long.toFixed(1)} in max @ 300 DPI).</span>`;
    } else if (max300Long >= 10 && max300Short >= 8) {
      advice.className = 'status-callout ok';
      advice.innerHTML = `<span><strong>Small/Medium Print Ready:</strong> Sharp up to ${max300Short.toFixed(1)}&times;${max300Long.toFixed(1)} in @ 300 DPI; use 240 DPI for 11&times;14 or 13&times;19.</span>`;
    } else {
      advice.className = 'status-callout warn';
      advice.innerHTML = `<span><strong>Web / Small Print Resolution:</strong> Best kept to small proofs (&le;5&times;7) or web viewing.</span>`;
    }
  }

  function switchTab(tabName) {
    state.tab = tabName;
    const isPrintTab = tabName === 'inchesToPixels';
    $('tabInchesToPixels').classList.toggle('active', isPrintTab);
    $('tabInchesToPixels').setAttribute('aria-selected', String(isPrintTab));
    $('tabResolutionToPrint').classList.toggle('active', !isPrintTab);
    $('tabResolutionToPrint').setAttribute('aria-selected', String(!isPrintTab));
    $('sectionInchesToPixels').classList.toggle('active', isPrintTab);
    $('sectionResolutionToPrint').classList.toggle('active', !isPrintTab);
    saveState();
  }

  function bindEvents() {
    $('tabInchesToPixels').addEventListener('click', () => switchTab('inchesToPixels'));
    $('tabResolutionToPrint').addEventListener('click', () => switchTab('resolutionToPrint'));

    $('unitToggleBtn').addEventListener('click', () => {
      state.unit = state.unit === 'in' ? 'cm' : 'in';
      syncUnitLabels();
      updatePrintToPixels();
      updateResolutionToPrint();
      saveState();
    });

    $('printPresetGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('.preset-btn');
      if (!btn) return;
      state.widthIn = Number(btn.dataset.w);
      state.heightIn = Number(btn.dataset.h);
      syncUnitLabels();
      updatePrintToPixels();
      saveState();
    });

    $('printWidth').addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (!Number.isFinite(val) || val <= 0) return;
      state.widthIn = state.unit === 'cm' ? val / CM_PER_INCH : val;
      updatePrintToPixels();
      saveState();
    });

    $('printHeight').addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (!Number.isFinite(val) || val <= 0) return;
      state.heightIn = state.unit === 'cm' ? val / CM_PER_INCH : val;
      updatePrintToPixels();
      saveState();
    });

    $('borderInput').addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (!Number.isFinite(val) || val < 0) return;
      state.borderIn = state.unit === 'cm' ? val / CM_PER_INCH : val;
      updatePrintToPixels();
      saveState();
    });

    $('swapPrintBtn').addEventListener('click', () => {
      const tmp = state.widthIn;
      state.widthIn = state.heightIn;
      state.heightIn = tmp;
      syncUnitLabels();
      updatePrintToPixels();
      saveState();
    });

    $('dpiPillRow').addEventListener('click', (e) => {
      const btn = e.target.closest('.dpi-pill');
      if (!btn) return;
      state.dpi = Number(btn.dataset.dpi);
      updatePrintToPixels();
      saveState();
    });

    $('customDpi').addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      if (!Number.isFinite(val) || val < 36) return;
      state.dpi = Math.min(1440, val);
      updatePrintToPixels();
      saveState();
    });

    $('copyDimsSpaceBtn').addEventListener('click', (e) => {
      copyText(e.currentTarget.dataset.copy, e.currentTarget.dataset.copy);
    });
    $('copyDimsXBtn').addEventListener('click', (e) => {
      copyText(e.currentTarget.dataset.copy, e.currentTarget.dataset.copy);
    });

    // Tab 2 events
    $('resPresetGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('.preset-btn');
      if (!btn) return;
      state.pxWidth = Number(btn.dataset.pw);
      state.pxHeight = Number(btn.dataset.ph);
      $('pxWidth').value = state.pxWidth;
      $('pxHeight').value = state.pxHeight;
      updateResolutionToPrint();
      saveState();
    });

    $('pxWidth').addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      if (!Number.isFinite(val) || val <= 0) return;
      state.pxWidth = val;
      updateResolutionToPrint();
      saveState();
    });

    $('pxHeight').addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      if (!Number.isFinite(val) || val <= 0) return;
      state.pxHeight = val;
      updateResolutionToPrint();
      saveState();
    });

    $('swapPxBtn').addEventListener('click', () => {
      const tmp = state.pxWidth;
      state.pxWidth = state.pxHeight;
      state.pxHeight = tmp;
      $('pxWidth').value = state.pxWidth;
      $('pxHeight').value = state.pxHeight;
      updateResolutionToPrint();
      saveState();
    });

    // Guide & DPI Table Modals
    $('openGuideBtn').addEventListener('click', () => $('guideModal').classList.add('open'));
    $('closeGuideBtn').addEventListener('click', () => $('guideModal').classList.remove('open'));
    $('guideModal').addEventListener('click', (e) => {
      if (e.target === $('guideModal')) $('guideModal').classList.remove('open');
    });

    $('openDpiTableBtn').addEventListener('click', () => $('dpiTableModal').classList.add('open'));
    $('closeDpiTableBtn').addEventListener('click', () => $('dpiTableModal').classList.remove('open'));
    $('dpiTableModal').addEventListener('click', (e) => {
      if (e.target === $('dpiTableModal')) {
        $('dpiTableModal').classList.remove('open');
        return;
      }
      const chip = e.target.closest('[data-apply-dpi]');
      if (!chip) return;
      const dpi = parseInt(chip.dataset.applyDpi, 10);
      if (!Number.isFinite(dpi)) return;
      state.dpi = dpi;
      switchTab('inchesToPixels');
      updatePrintToPixels();
      saveState();
      $('dpiTableModal').classList.remove('open');
      showToast(`Applied ${dpi} DPI`);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        $('guideModal').classList.remove('open');
        $('dpiTableModal').classList.remove('open');
      }
    });

    const openNativeShare = async () => {
      if (!navigator.share) return false;
      try {
        await navigator.share({
          title: 'PhotoPrint Calc — Wise Impressions',
          text: '300 DPI fine-art print & pixel calculator',
          url: window.location.href
        });
        return true;
      } catch (err) {
        if (err && err.name === 'AbortError') return true;
        return false;
      }
    };

    $('appleShareBtn').addEventListener('click', async () => {
      const ok = await openNativeShare();
      if (!ok) showToast('Use Safari Share button in toolbar');
    });

    $('copyAppUrlBtn').addEventListener('click', () => {
      copyText(window.location.href, 'App URL');
    });

    // Install controls
    const ua = navigator.userAgent || '';
    const isIos = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isMac = /macintosh|mac os x/i.test(ua) && !isIos;
    const isSafari = /safari/i.test(ua) && !/chrome|crios|chromium|edg|edgios|fxios|firefox|opr|opera/i.test(ua);

    const triggerInstall = async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          $('installBanner').classList.remove('visible');
          $('installBtn').hidden = true;
          showToast('Installing PhotoPrint Calc...');
        }
        deferredInstallPrompt = null;
        return;
      }

      if (isIos && navigator.share) {
        const shared = await openNativeShare();
        if (shared) return;
      }

      $('guideModal').classList.add('open');
    };

    $('installBtn').addEventListener('click', triggerInstall);
    $('bannerInstallBtn').addEventListener('click', triggerInstall);
    $('dismissBannerBtn').addEventListener('click', () => {
      state.bannerDismissed = true;
      $('installBanner').classList.remove('visible');
      saveState();
    });

    $('reloadUpdateBtn').addEventListener('click', () => {
      if (waitingWorker) {
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
      } else {
        window.location.reload();
      }
    });

    $('dismissUpdateBtn').addEventListener('click', () => {
      $('updateBanner').classList.remove('visible');
    });

    $('checkUpdateBtn').addEventListener('click', async () => {
      const statusEl = $('updateStatusText');
      const btn = $('checkUpdateBtn');

      if (!navigator.onLine) {
        statusEl.textContent = 'Offline — connect to internet to check for updates.';
        showToast('Offline — cannot check updates');
        return;
      }

      if (!swRegistration) {
        statusEl.textContent = 'Service Worker inactive in this browser session.';
        showToast('No active Service Worker');
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Checking...';
      statusEl.textContent = 'Checking GitHub Pages for a newer version...';

      try {
        await swRegistration.update();
        if (swRegistration.waiting) {
          waitingWorker = swRegistration.waiting;
          $('updateBanner').classList.add('visible');
          statusEl.innerHTML = '<strong>Update ready!</strong> Tap <em>Reload Now</em> at the top (or reopen the app).';
          showToast('Update ready to reload!');
        } else if (swRegistration.installing) {
          statusEl.textContent = 'Downloading update in background...';
          showToast('Downloading update...');
        } else {
          statusEl.innerHTML = 'You are on the latest version (<strong>v1.4</strong>).';
          showToast('App is up to date (v1.4)');
        }
      } catch (_) {
        statusEl.textContent = 'Could not reach update server. Try again shortly.';
        showToast('Update check failed');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Check for Update';
      }
    });

    if (isIos || (isMac && isSafari)) {
      const box = $('appleHelperBox');
      box.hidden = false;
      if (navigator.share) $('appleShareBtn').hidden = false;
      if (isIos) {
        $('appleHelperTitle').textContent = 'Install on iPhone / iPad';
        $('appleHelperDesc').textContent = 'Tap "Open Share Sheet" below (or Safari\'s Share icon), then scroll and tap "Add to Home Screen".';
      } else {
        $('appleHelperTitle').textContent = 'Install as a Mac Desktop App (Safari)';
        $('appleHelperDesc').textContent = 'Safari blocks automatic web app installs. In Safari\'s top menu bar click File → Add to Dock… (or click the toolbar Share icon → Add to Dock).';
      }
    }
  }

  function setupPWA() {
    const showUpdateReady = (worker) => {
      if (!worker) return;
      waitingWorker = worker;
      $('updateBanner').classList.add('visible');
      const statusEl = $('updateStatusText');
      if (statusEl) {
        statusEl.innerHTML = '<strong>Update ready!</strong> Tap <em>Reload Now</em> to apply.';
      }
    };

    const trackInstalling = (worker) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdateReady(swRegistration ? swRegistration.waiting || worker : worker);
        }
      });
    };

    if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      });

      window.addEventListener('load', () => {
        navigator.serviceWorker
          .register('./sw.js', { updateViaCache: 'none' })
          .then((reg) => {
            swRegistration = reg;
            if (reg.waiting && navigator.serviceWorker.controller) {
              showUpdateReady(reg.waiting);
            }
            if (reg.installing) {
              trackInstalling(reg.installing);
            }
            reg.addEventListener('updatefound', () => {
              trackInstalling(reg.installing);
            });
          })
          .catch(() => {});
      });
    }

    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

    const ua = navigator.userAgent || '';
    const isIos = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isMac = /macintosh|mac os x/i.test(ua) && !isIos;
    const isSafari = /safari/i.test(ua) && !/chrome|crios|chromium|edg|edgios|fxios|firefox|opr|opera/i.test(ua);

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      if (!isStandalone) {
        $('installBtnText').textContent = 'Install';
        $('installBtn').hidden = false;
        if (!state.bannerDismissed) {
          $('installBanner').classList.add('visible');
        }
      }
    });

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      $('installBtn').hidden = true;
      $('installBanner').classList.remove('visible');
      showToast('PhotoPrint Calc installed!');
    });

    if (!isStandalone && isIos) {
      $('installBtnText').textContent = navigator.share ? 'Share / Add' : 'Install';
      $('installBtn').hidden = false;
      if (!state.bannerDismissed) {
        $('installBannerCopy').innerHTML = '<strong>Add PhotoPrint Calc</strong> to your iPhone Home Screen for offline studio use.';
        $('bannerInstallBtn').textContent = navigator.share ? 'Open Share Sheet' : 'How to Add';
        $('installBanner').classList.add('visible');
      }
    } else if (!isStandalone && isMac && isSafari) {
      $('installBtnText').textContent = 'Add to Dock';
      $('installBtn').hidden = false;
      if (!state.bannerDismissed) {
        $('installBannerCopy').innerHTML = '<strong>Add to Mac Dock:</strong> Use Safari <strong>File &rarr; Add to Dock&hellip;</strong> for a standalone desktop app.';
        $('bannerInstallBtn').textContent = 'Show Steps';
        $('installBanner').classList.add('visible');
      }
    }
  }

  // Init
  loadState();
  bindEvents();
  setupPWA();
  $('pxWidth').value = state.pxWidth;
  $('pxHeight').value = state.pxHeight;
  syncUnitLabels();
  switchTab(state.tab);
  updatePrintToPixels();
  updateResolutionToPrint();
})();
