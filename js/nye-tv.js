(function () {
  const params = new URLSearchParams(window.location.search);
  const tvId = Math.max(1, Math.min(8, Number(params.get('tv') || 1)));
  const SCENES = ['countdown', 'karaoke', 'wanted', 'ambient'];
  const SCENE_LABELS = {
    countdown: 'WESTERN NYE COUNTDOWN',
    karaoke: 'WESTERN KARAOKE STAGE',
    wanted: 'OUTLAW WANTED BOARD',
    ambient: 'COASTERS SALOON AMBIENT',
    midnight: 'HAPPY NEW YEAR 2027'
  };

  // Real target: 2027-01-01 00:00:00 Pacific/Auckland (UTC+13 NZDT)
  const REAL_NYE_TARGET_MS = Date.parse('2027-01-01T00:00:00+13:00');

  const els = {
    stage: document.getElementById('stage'),
    bgCanvas: document.getElementById('bgCanvas'),
    fxCanvas: document.getElementById('fxCanvas'),
    tvBadge: document.getElementById('tvBadge'),
    liveClock: document.getElementById('liveClock'),
    cdHours: document.getElementById('cdHours'),
    cdMins: document.getElementById('cdMins'),
    cdSecs: document.getElementById('cdSecs'),
    ambientCountdown: document.getElementById('ambientCountdown'),
    kNowSinging: document.getElementById('kNowSinging'),
    kNowSong: document.getElementById('kNowSong'),
    kUpNext: document.getElementById('kUpNext'),
    kUpNextSong: document.getElementById('kUpNextSong'),
    wHeadline: document.getElementById('wHeadline'),
    wMessage: document.getElementById('wMessage'),
    wSubtext: document.getElementById('wSubtext'),
    eqBars: document.getElementById('eqBars'),
    tenSecOverlay: document.getElementById('tenSecOverlay'),
    tenSecNum: document.getElementById('tenSecNum'),
    progressFill: document.getElementById('progressFill'),
    progressSceneName: document.getElementById('progressSceneName'),
    progressRightMeta: document.getElementById('progressRightMeta'),
    sceneNodes: Array.from(document.querySelectorAll('.scene'))
  };

  // Fit 1920x1080 stage cleanly to any viewport
  function fitStage() {
    const vw = window.innerWidth || 1920;
    const vh = window.innerHeight || 1080;
    const scale = Math.min(vw / 1920, vh / 1080);
    els.stage.style.transform = `translate(-50%, -50%) scale(${scale})`;
  }
  fitStage();
  window.addEventListener('resize', fitStage);

  // Build Karaoke Equalizer Bars
  const eqBarEls = [];
  for (let i = 0; i < 16; i++) {
    const b = document.createElement('div');
    b.className = 'eq-bar';
    b.style.height = '24px';
    els.eqBars.appendChild(b);
    eqBarEls.push(b);
  }

  // Shared Synced State
  let serverOffsetMs = 0;
  let wsConnected = false;
  let layoutMeta = { xNorm: (tvId - 1) / 7 };
  let remoteState = {
    slideDurationSec: 20,
    paused: false,
    locked: false,
    globalOverride: null,
    testTargetEpochMs: null,
    tvModes: { 1: 'auto', 2: 'auto', 3: 'auto', 4: 'auto', 5: 'auto', 6: 'auto', 7: 'auto', 8: 'auto' },
    karaoke: {
      nowSinging: 'OPEN MIC — SIGN UP NOW!',
      songTitle: 'WESTERN KARAOKE PARTY FROM 8PM',
      upNext: 'COASTERS OUTLAWS',
      upNextSong: 'COUNTRY ROADS • FRIENDS IN LOW PLACES'
    },
    wanted: {
      headline: 'WESTERN N.Y.E. KARAOKE PARTY',
      message: 'BEST DRESSED COWBOY & COWGIRL PRIZES!',
      subtext: 'KARAOKE FROM 8PM • COUNTDOWN TO 2027 • COASTERS TAVERN REDWOOD'
    }
  };

  // Local Slideshow Controls
  let slideIdx = 0;
  let slideElapsedMs = 0;
  let localPaused = false;
  let localLocked = false;
  let localDurationSec = 20;
  let activeSceneKey = 'countdown';
  let lastTenSecShown = null;
  let midnightTriggered = false;

  function syncedNow() {
    return Date.now() + serverOffsetMs;
  }

  function applyContentFromState() {
    const k = remoteState.karaoke || {};
    els.kNowSinging.textContent = k.nowSinging || 'OPEN MIC — SIGN UP NOW!';
    els.kNowSong.textContent = k.songTitle || 'WESTERN KARAOKE PARTY FROM 8PM';
    els.kUpNext.textContent = k.upNext || 'COASTERS OUTLAWS';
    els.kUpNextSong.textContent = k.upNextSong || 'COUNTRY ROADS • FRIENDS IN LOW PLACES';

    const w = remoteState.wanted || {};
    els.wHeadline.textContent = w.headline || 'WESTERN N.Y.E. KARAOKE PARTY';
    els.wMessage.textContent = w.message || 'BEST DRESSED COWBOY & COWGIRL PRIZES!';
    els.wSubtext.textContent = w.subtext || 'KARAOKE FROM 8PM • COUNTDOWN TO 2027 • COASTERS TAVERN REDWOOD';

    if (typeof remoteState.slideDurationSec === 'number') {
      localDurationSec = remoteState.slideDurationSec;
    }
  }

  function showScene(key) {
    if (activeSceneKey === key) return;
    activeSceneKey = key;
    els.sceneNodes.forEach((node) => {
      node.classList.toggle('is-active', node.dataset.scene === key);
    });
    els.progressSceneName.textContent = `SCENE: ${SCENE_LABELS[key] || key.toUpperCase()}`;
  }

  function nextSlide() {
    slideIdx = (slideIdx + 1) % SCENES.length;
    slideElapsedMs = 0;
    showScene(SCENES[slideIdx]);
  }

  function prevSlide() {
    slideIdx = (slideIdx - 1 + SCENES.length) % SCENES.length;
    slideElapsedMs = 0;
    showScene(SCENES[slideIdx]);
  }

  function resetToFirstSlide() {
    slideIdx = 0;
    slideElapsedMs = 0;
    showScene(SCENES[0]);
  }

  function updateBadges() {
    const isFrozen = localLocked || remoteState.locked;
    const isPaused = localPaused || remoteState.paused;
    const tvMode = remoteState.globalOverride || (remoteState.tvModes && remoteState.tvModes[tvId]) || 'auto';

    let statusText = `TV ${tvId} • ${wsConnected ? 'SYNCED' : 'STANDALONE'}`;
    if (isFrozen) statusText = `TV ${tvId} • LOCKED`;
    else if (isPaused) statusText = `TV ${tvId} • PAUSED`;
    else if (tvMode !== 'auto') statusText = `TV ${tvId} • ${tvMode.toUpperCase()}`;

    els.tvBadge.textContent = statusText;
    els.tvBadge.classList.toggle('is-locked', isFrozen);

    const modeLabel = isFrozen ? 'LOCKED' : isPaused ? 'PAUSED' : tvMode.toUpperCase();
    els.progressRightMeta.textContent = `${modeLabel} • ${localDurationSec}s • [SPACE] PAUSE • [0] LOCK • [A] ADMIN • [R] REMOTE`;
  }

  // Slideshow Keyboard Navigation Rules (with Input Guard)
  window.addEventListener('keydown', (e) => {
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      prevSlide();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      nextSlide();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      resetToFirstSlide();
    } else if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      localPaused = !localPaused;
      updateBadges();
    } else if (e.key === 'a' || e.key === 'A') {
      e.preventDefault();
      window.open('admin.html', '_blank');
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      window.open('remote.html', '_blank');
    } else if (e.key >= '1' && e.key <= '9') {
      e.preventDefault();
      localDurationSec = Number(e.key) * 10;
      slideElapsedMs = 0;
      updateBadges();
    } else if (e.key === '0') {
      e.preventDefault();
      localLocked = !localLocked;
      updateBadges();
    }
  });

  // WebSocket Sync Connection
  function connectWS() {
    if (window.location.protocol === 'file:' || window.location.hostname.endsWith('github.io')) {
      wsConnected = false;
      updateBadges();
      return;
    }
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProto}//${window.location.host}/?role=tv&tv=${tvId}`;
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (e) {
      wsConnected = false;
      updateBadges();
      return;
    }

    ws.addEventListener('open', () => {
      wsConnected = true;
      ws.send(JSON.stringify({ type: 'ping', clientTime: Date.now() }));
      updateBadges();
    });

    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'pong') {
          const rtt = Date.now() - msg.clientTime;
          serverOffsetMs = msg.serverTime - (Date.now() - rtt / 2);
        } else if (msg.type === 'sync') {
          if (msg.serverTime) serverOffsetMs = msg.serverTime - Date.now();
          if (msg.layout && msg.layout[tvId]) layoutMeta = msg.layout[tvId];
          if (msg.state) {
            remoteState = msg.state;
            applyContentFromState();
            if (!remoteState.testTargetEpochMs && remoteState.globalOverride !== 'midnight') {
              midnightTriggered = false;
            }
          }
          updateBadges();
        } else if (msg.type === 'heartbeat') {
          if (msg.serverTime) serverOffsetMs = msg.serverTime - Date.now();
        } else if (msg.type === 'fireworks') {
          // Stagger burst wave across the 8 TVs using floorplan xNorm!
          const waveDelayMs = Math.round((layoutMeta.xNorm || 0) * 650);
          setTimeout(() => launchFireworksSalvo(7), waveDelayMs);
        }
      } catch (e) {}
    });

    ws.addEventListener('close', () => {
      wsConnected = false;
      updateBadges();
      setTimeout(connectWS, 3000);
    });
  }

  // ================= 60FPS BACKGROUND CANVAS (WESTERN NIGHT SKY & EMBERS) =================
  const bgCtx = els.bgCanvas.getContext('2d');
  const W = 1920;
  const H = 1080;

  const stars = Array.from({ length: 130 }, () => ({
    x: Math.random() * W,
    y: Math.random() * (H * 0.72),
    r: 0.8 + Math.random() * 2.2,
    phase: Math.random() * Math.PI * 2,
    speed: 0.015 + Math.random() * 0.03
  }));

  const embers = Array.from({ length: 70 }, () => ({
    x: Math.random() * W,
    y: H + Math.random() * 200,
    r: 1.5 + Math.random() * 3.5,
    vy: -(0.7 + Math.random() * 1.9),
    vx: (Math.random() - 0.5) * 0.7,
    phase: Math.random() * Math.PI * 2,
    hue: 22 + Math.random() * 26
  }));

  function drawBackground() {
    bgCtx.clearRect(0, 0, W, H);

    // Subtle warm horizon glow
    const horizon = bgCtx.createLinearGradient(0, H * 0.52, 0, H);
    horizon.addColorStop(0, 'rgba(185, 28, 28, 0)');
    horizon.addColorStop(0.65, 'rgba(185, 28, 28, 0.14)');
    horizon.addColorStop(1, 'rgba(255, 140, 26, 0.22)');
    bgCtx.fillStyle = horizon;
    bgCtx.fillRect(0, H * 0.52, W, H * 0.48);

    // Desert Canyon Silhouette at bottom
    bgCtx.fillStyle = 'rgba(10, 4, 6, 0.82)';
    bgCtx.beginPath();
    bgCtx.moveTo(0, H);
    bgCtx.lineTo(0, H - 150);
    bgCtx.lineTo(180, H - 210);
    bgCtx.lineTo(310, H - 140);
    bgCtx.lineTo(540, H - 170);
    bgCtx.lineTo(740, H - 110);
    bgCtx.lineTo(1060, H - 125);
    bgCtx.lineTo(1320, H - 195);
    bgCtx.lineTo(1540, H - 135);
    bgCtx.lineTo(1760, H - 220);
    bgCtx.lineTo(W, H - 160);
    bgCtx.lineTo(W, H);
    bgCtx.closePath();
    bgCtx.fill();

    // Twinkling desert stars
    for (const s of stars) {
      s.phase += s.speed;
      const a = 0.2 + (Math.sin(s.phase) * 0.5 + 0.5) * 0.75;
      bgCtx.fillStyle = `rgba(255, 240, 200, ${a})`;
      bgCtx.beginPath();
      bgCtx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      bgCtx.fill();
    }

    // Rising campfire embers
    for (const em of embers) {
      em.phase += 0.03;
      em.y += em.vy;
      em.x += em.vx + Math.sin(em.phase) * 0.55;
      if (em.y < -20) {
        em.y = H + 20;
        em.x = Math.random() * W;
      }
      const alpha = Math.max(0, Math.min(0.85, (em.y / H) * 0.9));
      bgCtx.fillStyle = `hsla(${em.hue}, 100%, 62%, ${alpha})`;
      bgCtx.beginPath();
      bgCtx.arc(em.x, em.y, em.r, 0, Math.PI * 2);
      bgCtx.fill();
    }
  }

  // ================= 60FPS FX CANVAS (FIREWORKS & GOLD CONFETTI) =================
  const fxCtx = els.fxCanvas.getContext('2d');
  const particles = [];
  const confetti = [];
  const FW_COLORS = ['#ffe89e', '#f5c542', '#ff8c1a', '#ff2e4c', '#00e5ff', '#ffffff'];

  function explodeFirework(x, y) {
    const color = FW_COLORS[Math.floor(Math.random() * FW_COLORS.length)];
    const count = 58 + Math.floor(Math.random() * 28);
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.15;
      const speed = 2.5 + Math.random() * 8.5;
      particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 1,
        decay: 0.011 + Math.random() * 0.012,
        size: 2.2 + Math.random() * 3.2,
        color
      });
    }
  }

  function launchFireworksSalvo(count = 5) {
    for (let i = 0; i < count; i++) {
      setTimeout(() => {
        const x = 220 + Math.random() * (W - 440);
        const y = 140 + Math.random() * (H * 0.45);
        explodeFirework(x, y);
      }, i * 240);
    }
    // Spawn falling gold confetti stars
    for (let i = 0; i < 45; i++) {
      confetti.push({
        x: Math.random() * W,
        y: -20 - Math.random() * 220,
        vy: 2.2 + Math.random() * 3.6,
        vx: (Math.random() - 0.5) * 1.8,
        size: 6 + Math.random() * 10,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.14,
        color: FW_COLORS[Math.floor(Math.random() * 4)],
        life: 1
      });
    }
  }

  function drawFX() {
    fxCtx.clearRect(0, 0, W, H);

    // Continuous celebratory fireworks while in Midnight 2027 mode
    if (activeSceneKey === 'midnight' && Math.random() < 0.045) {
      explodeFirework(180 + Math.random() * (W - 360), 120 + Math.random() * (H * 0.48));
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.09;
      p.vx *= 0.985;
      p.life -= p.decay;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      fxCtx.globalAlpha = p.life;
      fxCtx.fillStyle = p.color;
      fxCtx.beginPath();
      fxCtx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      fxCtx.fill();
    }

    for (let i = confetti.length - 1; i >= 0; i--) {
      const c = confetti[i];
      c.x += c.vx;
      c.y += c.vy;
      c.rot += c.vrot;
      if (c.y > H + 30) {
        confetti.splice(i, 1);
        continue;
      }
      fxCtx.save();
      fxCtx.translate(c.x, c.y);
      fxCtx.rotate(c.rot);
      fxCtx.fillStyle = c.color;
      fxCtx.globalAlpha = 0.9;
      fxCtx.fillRect(-c.size / 2, -c.size / 3, c.size, c.size * 0.65);
      fxCtx.restore();
    }
    fxCtx.globalAlpha = 1;
  }

  // ================= MAIN TICK LOOP =================
  let lastFrameTs = performance.now();

  function formatNZClockHTML(nowMs) {
    const parts = new Intl.DateTimeFormat('en-NZ', {
      timeZone: 'Pacific/Auckland',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(new Date(nowMs));
    const h = parts.find((p) => p.type === 'hour')?.value || '00';
    const m = parts.find((p) => p.type === 'minute')?.value || '00';
    const s = parts.find((p) => p.type === 'second')?.value || '00';
    return `${h}<span class="blink-colon">:</span>${m}<span class="blink-colon">:</span>${s}`;
  }

  function updateClocksAndSlides(nowPerf) {
    const dt = Math.min(200, nowPerf - lastFrameTs);
    lastFrameTs = nowPerf;
    const nowMs = syncedNow();

    // Update top-right NZ clock (blinking colons)
    els.liveClock.innerHTML = formatNZClockHTML(nowMs);

    // Target countdown (Test 10s override or real NZ Midnight 2027)
    const targetMs = remoteState.testTargetEpochMs || REAL_NYE_TARGET_MS;
    const diffMs = targetMs - nowMs;

    if (diffMs > 0) {
      const totalSec = Math.ceil(diffMs / 1000);
      const hrs = Math.floor(totalSec / 3600);
      const mins = Math.floor((totalSec % 3600) / 60);
      const secs = totalSec % 60;
      const hh = String(hrs).padStart(2, '0');
      const mm = String(mins).padStart(2, '0');
      const ss = String(secs).padStart(2, '0');

      els.cdHours.textContent = hh;
      els.cdMins.textContent = mm;
      els.cdSecs.textContent = ss;
      els.ambientCountdown.innerHTML = `${hh}<span class="blink-colon">:</span>${mm}<span class="blink-colon">:</span>${ss}`;

      // Synchronized 10-second full-screen takeover across ALL 8 TVs!
      if (totalSec <= 10 && totalSec >= 1) {
        els.tenSecOverlay.classList.add('is-visible');
        if (lastTenSecShown !== totalSec) {
          lastTenSecShown = totalSec;
          els.tenSecNum.textContent = String(totalSec);
          els.tenSecNum.style.animation = 'none';
          void els.tenSecNum.offsetWidth;
          els.tenSecNum.style.animation = '';
        }
      } else {
        els.tenSecOverlay.classList.remove('is-visible');
        lastTenSecShown = null;
      }
    } else {
      // MIDNIGHT REACHED!
      els.tenSecOverlay.classList.remove('is-visible');
      els.cdHours.textContent = '00';
      els.cdMins.textContent = '00';
      els.cdSecs.textContent = '00';
      els.ambientCountdown.innerHTML = `2027`;
      if (!midnightTriggered) {
        midnightTriggered = true;
        showScene('midnight');
        const waveDelayMs = Math.round((layoutMeta.xNorm || 0) * 600);
        setTimeout(() => launchFireworksSalvo(10), waveDelayMs);
      }
    }

    // Scene selection & 32px progress bar
    const effectiveMode = remoteState.globalOverride || (remoteState.tvModes && remoteState.tvModes[tvId]) || 'auto';
    const isFrozen = localLocked || remoteState.locked;
    const isPaused = localPaused || remoteState.paused;

    if (midnightTriggered || effectiveMode === 'midnight') {
      showScene('midnight');
      els.progressFill.style.width = '100%';
    } else if (effectiveMode !== 'auto') {
      showScene(effectiveMode);
      els.progressFill.style.width = '100%';
    } else {
      if (!isFrozen && !isPaused) {
        slideElapsedMs += dt;
        const durMs = localDurationSec * 1000;
        if (slideElapsedMs >= durMs) {
          nextSlide();
        }
        els.progressFill.style.width = `${Math.min(100, (slideElapsedMs / durMs) * 100)}%`;
      }
    }

    // Animate Karaoke EQ bars smoothly
    if (activeSceneKey === 'karaoke') {
      const t = nowPerf * 0.006;
      eqBarEls.forEach((bar, i) => {
        const h = 22 + Math.abs(Math.sin(t + i * 0.65) * Math.cos(t * 0.7 + i * 0.3)) * 112;
        bar.style.height = `${Math.round(h)}px`;
      });
    }
  }

  function loop(nowPerf) {
    updateClocksAndSlides(nowPerf);
    drawBackground();
    drawFX();
    requestAnimationFrame(loop);
  }

  applyContentFromState();
  updateBadges();
  connectWS();
  requestAnimationFrame(loop);
})();
