(function () {
  'use strict';
  var R = window.ZombieRules;
  var Platform = window.ZombiePlatform;
  var Renderer = window.ZombieRenderer;
  var Audio = window.ZombieAudio;
  var SOLUTIONS = window.ZOMBIE_SOLUTIONS || {};
  var SAVE_KEY = 'zombie-defense.v3.progress';
  var TIP_KEY = 'zombie-defense.v3.tips';
  var MUTE_KEY = 'zombie-defense.v3.muted';
  var $ = function (id) { return document.getElementById(id); };
  var params = new URLSearchParams(location.search);
  var fast = params.get('fast') === '1';

  var progress = loadProgress();
  var seenTips = Platform.storageGet(TIP_KEY, {});
  var storage = {
    getMuted: function () { return Platform.storageGet(MUTE_KEY, false); }
  };
  var audio = new Audio(storage);
  audio.setMuted(storage.getMuted());

  var canvas = $('cv');
  var renderer = new Renderer(canvas);
  var state = null;
  var screen = 'menu';
  var busy = false;
  var paused = false;
  var resultTimer = 0;
  var waveTimer = 0;
  var wavePending = false;
  var lastOutcome = null;
  var autoplay = params.get('autoplay') === '1';
  var autoplayResults = [];
  var autoplayDone = false;
  var autoplayRunning = false;
  var runCount = Math.max(1, Math.min(10, Number(params.get('count')) || 10));
  var runStart = clamp(Number(params.get('level')) || 1, 1, 10) - 1;
  var levelStartedAt = 0;
  var tutorialTimer = 0;
  var selectedLevel = runStart;
  var activePointer = null;
  var lastTime = performance.now();
  var debugScenario = null;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
  function loadProgress() {
    var saved = Platform.storageGet(SAVE_KEY, null);
    if (!saved || !Array.isArray(saved.stars)) saved = { stars: [], scores: [], bestCombo: [], unlocked: 1 };
    saved.stars = saved.stars.slice(0, 10);
    saved.scores = saved.scores || [];
    saved.bestCombo = saved.bestCombo || [];
    saved.unlocked = clamp(saved.unlocked || 1, 1, 10);
    return saved;
  }
  function saveProgress() { Platform.storageSet(SAVE_KEY, progress); }
  function starsText(n) { return '★★★'.slice(0, n) + '☆☆☆'.slice(0, 3 - n); }
  function shotName(shot) {
    if (!shot) return '—';
    if (shot.kind === 'pierce') return '穿透弹';
    if (shot.kind === 'blast') return '爆炸弹';
    if (shot.kind === 'split') return '分裂弹';
    return R.COLOR_NAMES[shot.color] + '色子弹';
  }
  function shotIcon(shot) {
    if (!shot) return '';
    if (shot.kind === 'pierce') return '➤';
    if (shot.kind === 'blast') return '✹';
    if (shot.kind === 'split') return '⋔';
    return R.SYMBOLS[shot.color];
  }

  function setScreen(next) {
    screen = next;
    renderer.setBackground(next);
    document.body.dataset.screen = next;
    ['menu-screen', 'levels-screen', 'battle-hud'].forEach(id => {
      $(id).classList.toggle('hidden', id === 'menu-screen' ? next !== 'menu' : id === 'levels-screen' ? next !== 'levels' : next !== 'battle');
    });
    if (next !== 'battle') {
      hideModal();
      $('tutorial').classList.add('hidden');
    }
  }

  function showModal(id) {
    ['target-card', 'pause-card', 'result-card', 'share-card'].forEach(card => $(card).classList.add('hidden'));
    $(id).classList.remove('hidden');
    $('modal-backdrop').classList.remove('hidden');
  }
  function hideModal() {
    ['target-card', 'pause-card', 'result-card', 'share-card'].forEach(card => $(card).classList.add('hidden'));
    $('modal-backdrop').classList.add('hidden');
  }

  function updateSafeAreas() {
    var probe = $('safe-probe');
    var style = getComputedStyle(probe);
    var scale = renderer.scale || 1;
    renderer.safe = {
      top: (parseFloat(style.paddingTop) || 0) / scale,
      bottom: (parseFloat(style.paddingBottom) || 0) / scale
    };
  }
  renderer.onResize = function () {
    updateSafeAreas();
    var L = renderer.layout;
    var safe = renderer.safe || { top: 0, bottom: 0 };
    $('stage').style.setProperty('--safe-top', safe.top + 'px');
    $('stage').style.setProperty('--safe-bottom', safe.bottom + 'px');
    // 顶部 HUD 与棋盘随安全区下移，底部枪械避开 Home 指示条。
    L.gridY = 146 + safe.top;
    L.boardY = L.gridY - 16;
    L.lineY = L.gridY + L.cell * R.ROWS;
    L.queueY = clamp(L.lineY + 58, L.lineY + 58, L.slingY - 142);
    L.slingY = renderer.H - 100 - safe.bottom;
    L.queueY = Math.min(L.queueY, L.slingY - 142);
    positionDom();
  };

  function positionDom() {
    if (!renderer.layout) return;
    var L = renderer.layout;
    var safe = renderer.safe || { top: 0, bottom: 0 };
    $('topbar').style.top = (10 + safe.top) + 'px';
    $('stats').style.top = (60 + safe.top) + 'px';
    $('queue-wrap').style.top = L.queueY + 'px';
    $('tutorial').style.top = (L.lineY + 10) + 'px';
    var hint = $('safe-bottom-note');
    if (hint) hint.style.bottom = Math.max(4, safe.bottom * 0.35) + 'px';
  }

  function renderMenu() {
    var totalStars = progress.stars.reduce((a, b) => a + (b || 0), 0);
    $('menu-stars').textContent = totalStars + ' / 30';
    $('menu-levels').textContent = progress.unlocked + ' / 10 关已解锁';
    var continueIndex = clamp(progress.unlocked - 1, 0, 9);
    $('btn-start').textContent = totalStars > 0 ? '继续防守 · 第 ' + (continueIndex + 1) + ' 关' : '开始防守';
    $('mute-menu').textContent = audio.muted ? '静音' : '音效';
    $('mute-battle').textContent = audio.muted ? '🔇' : '♪';
  }

  function renderLevels() {
    var grid = $('level-grid');
    grid.innerHTML = '';
    R.LEVELS.forEach(function (level, i) {
      var locked = i + 1 > progress.unlocked;
      var button = document.createElement('button');
      button.className = 'level-card' + (locked ? ' locked' : '') + ((progress.stars[i] || 0) ? ' cleared' : '');
      button.dataset.level = String(i + 1);
      button.disabled = locked;
      button.innerHTML = '<span class="level-num">' + String(i + 1).padStart(2, '0') + '</span>' +
        '<span class="level-name">' + level.name + '</span>' +
        '<span class="level-stars">' + (locked ? '🔒' : starsText(progress.stars[i] || 0)) + '</span>' +
        '<span class="level-best">' + (progress.scores[i] ? '最高 ' + progress.scores[i] : level.subtitle) + '</span>';
      button.addEventListener('click', function () { audio.ui(); openTarget(i); });
      grid.appendChild(button);
    });
    $('levels-total').textContent = progress.stars.reduce((a, b) => a + (b || 0), 0) + ' / 30 星';
  }

  function openTarget(index, force) {
    if (!force && index + 1 > progress.unlocked) return;
    selectedLevel = index;
    var level = R.LEVELS[index];
    $('target-number').textContent = 'LEVEL ' + String(index + 1).padStart(2, '0');
    $('target-title').textContent = level.name;
    $('target-subtitle').textContent = level.subtitle;
    $('target-tip').textContent = level.tip;
    $('target-ammo').textContent = R.totalAmmo(level);
    $('target-zombies').textContent = R.totalZombies(level) + ' / ' + (level.waves ? level.waves.length : 1) + ' 波';
    $('target-specials').textContent = summarizeSpecials(level.waves ? level.waves.reduce(function (all, wave) { return all.concat(wave.queue || []); }, []) : level.queue);
    showModal('target-card');
  }

  function summarizeSpecials(queue) {
    var specials = [];
    queue.forEach(function (q) {
      var s = R.shotFromString(q);
      if (s.kind !== 'normal' && specials.indexOf(s.kind) < 0) specials.push({ pierce: '穿透', blast: '爆炸', split: '分裂' }[s.kind]);
    });
    return specials.length ? specials.join(' · ') : '基础色鸟';
  }

  function beginLevel(index, immediate) {
    selectedLevel = index;
    clearTimeout(tutorialTimer);
    clearTimeout(waveTimer);
    waveTimer = 0;
    wavePending = false;
    state = R.createState(debugScenario || R.LEVELS[index], { levelIndex: index });
    state.deadForDebug = [];
    state.waveShots = new Array(state.totalWaves).fill(0);
    levelStartedAt = performance.now();
    debugScenario = null;
    renderer.resetVisuals();
    renderer.setState(state);
    renderer.aimCol = 3;
    $('wave-announce').classList.add('hidden');
    busy = false;
    paused = false;
    lastOutcome = null;
    clearTimeout(resultTimer);
    setScreen('battle');
    hideModal();
    updateHUD();
    positionDom();
    var key = String(index + 1);
    if (!seenTips[key]) {
      $('tutorial').textContent = R.LEVELS[index].tip;
      $('tutorial').classList.remove('hidden');
      tutorialTimer = setTimeout(() => $('tutorial').classList.add('hidden'), 6500);
      seenTips[key] = true;
      Platform.storageSet(TIP_KEY, seenTips);
    } else $('tutorial').classList.add('hidden');
    if (!immediate && params.get('autoplay') !== '1') {
      // 正常流程从目标卡进入；此分支保留给调试 startLevel。
    }
  }

  function updateHUD() {
    if (!state) return;
    var alive = R.aliveZombies(state).length;
    var danger = state.zombies.some(z => z.row >= 6);
    $('hud-level').textContent = String(state.levelIndex + 1).padStart(2, '0') + ' · ' + (state.level.name || '测试局面');
    $('hud-target').textContent = alive;
    $('hud-target-card').classList.toggle('danger', danger);
    $('hud-wave').textContent = '第 ' + (state.waveIndex + 1) + ' / ' + state.totalWaves + ' 波';
    $('hud-target-label').textContent = danger ? '危险' : '僵尸';
    $('hud-combo').textContent = state.combo;
    $('hud-best-combo').textContent = '最高 ' + state.maxCombo;
    $('hud-ammo').textContent = R.remainingAmmo(state);
    var futureAmmo = state.waves.slice(state.waveIndex + 1).reduce(function (sum, wave) {
      return sum + (wave.queue || wave.shots || []).length;
    }, 0);
    $('hud-ammo-total').textContent = futureAmmo ? '后续 +' + futureAmmo : '发';
    $('hud-score').textContent = state.score;
    renderQueue();
  }

  function renderQueue() {
    var current = R.currentShot(state);
    var upcoming = state.queue.slice(state.shotIndex + 1, state.shotIndex + 4);
    var currentEl = $('queue-current');
    if (!current) {
      currentEl.innerHTML = '<div class="current-bird empty">—</div><div><b>弹尽</b><small>等待结算</small></div>';
    } else {
      currentEl.innerHTML = '<div class="current-bird" style="--bird:' + R.COLOR_HEX[current.color] + '">' + shotIcon(current) + '</div>' +
        '<div class="current-copy"><span>当前子弹</span><b>' + shotName(current) + '</b><small>' + (current.kind === 'normal' ? '同色击杀 · 异色踉跄' : current.kind === 'pierce' ? '贯穿当前列' : current.kind === 'blast' ? '3×3 范围' : '左 / 中 / 右') + '</small></div>';
    }
    $('queue-next').innerHTML = upcoming.map(function (shot, i) {
      return '<div class="next-shot' + (i === 0 ? ' first' : '') + '" style="--bird:' + R.COLOR_HEX[shot.color] + '" title="' + shotName(shot) + '">' +
        '<span>' + shotIcon(shot) + '</span><small>' + (shot.kind === 'normal' ? R.SYMBOLS[shot.color] : ({ pierce: '穿', blast: '爆', split: '分' }[shot.kind])) + '</small></div>';
    }).join('') || '<span class="queue-end">后续为空</span>';
  }

  function playerShoot(col) {
    if (!state || screen !== 'battle' || paused || busy || wavePending || state.status !== 'playing') return null;
    var actualCol = clamp(col == null ? renderer.aimCol : Math.round(col), 0, R.COLS - 1);
    renderer.aimCol = actualCol;
    var shot = R.currentShot(state);
    if (!shot) return null;
    state.waveShots[state.waveIndex] = (state.waveShots[state.waveIndex] || 0) + 1;
    $('tutorial').classList.add('hidden');
    clearTimeout(tutorialTimer);
    busy = true;
    audio.unlock();
    renderer.launch(actualCol, shot);
    var beforeZombies = state.zombies.slice();
    var outcome = R.fire(state, actualCol);
    beforeZombies.forEach(function (z) {
      if (!state.zombies.some(function (current) { return current.id === z.id; })) {
        state.deadForDebug = state.deadForDebug || [];
        if (!state.deadForDebug.some(function (old) { return old.id === z.id; })) state.deadForDebug.push(z);
      }
    });
    lastOutcome = outcome;
    renderer.setState(state);
    renderer.handleEvents(outcome.events);
    audio.events(outcome.events);
    if (outcome.kills >= 2) renderer.comboBanner(outcome.kills, state.maxCombo);
    if (outcome.events.some(e => e.type === 'stagger')) Platform.vibrate(12);
    if (outcome.events.some(e => e.type === 'bomb-blast' || e.type === 'blast')) Platform.vibrate([25, 25, 35]);
    updateHUD();
    if (state.status === 'wave-clear') {
      scheduleNextWave(outcome);
    } else if (state.status === 'won') {
      saveWin();
      resultTimer = setTimeout(showWin, fast ? 180 : 780);
    } else if (state.status === 'lost') {
      resultTimer = setTimeout(showLose, fast ? 180 : 700);
    } else {
      if (state.zombies.some(z => z.row >= 6)) audio.danger();
      setTimeout(function () { busy = false; }, fast ? 35 : 250);
    }
    return outcome;
  }

  function scheduleNextWave(outcome) {
    wavePending = true;
    busy = true;
    var cleared = outcome.wave;
    var next = cleared + 1;
    $('wave-announce-title').textContent = '第 ' + cleared + ' 波清空！';
    $('wave-announce-sub').textContent = '第 ' + next + ' / ' + state.totalWaves + ' 波正在进入 · 即将获得补给';
    $('wave-announce').classList.remove('hidden');
    renderer.banner = { text: '波次清空', sub: '下一波正在逼近', life: 1.15, maxLife: 1.15, color: '#9ff1ff' };
    audio.events([{ type: 'wave-clear' }]);
    clearTimeout(waveTimer);
    waveTimer = setTimeout(function () {
      if (!state || state.status !== 'wave-clear') return;
      if (paused) {
        // 暂停时不推进；恢复后重新计时。
        wavePending = true;
        return;
      }
      var events = R.advanceWave(state);
      waveTimer = 0;
      wavePending = false;
      busy = false;
      $('wave-announce').classList.add('hidden');
      renderer.resetVisuals();
      renderer.setState(state);
      if (events) {
        renderer.handleEvents(events);
        audio.events(events);
      }
      updateHUD();
      if (state.status === 'lost') resultTimer = setTimeout(showLose, fast ? 180 : 700);
    }, fast ? 260 : 900);
  }

  function saveWin() {
    var result = R.result(state);
    if (!result) return;
    var i = state.levelIndex;
    progress.stars[i] = Math.max(progress.stars[i] || 0, result.stars);
    progress.scores[i] = Math.max(progress.scores[i] || 0, result.score);
    progress.bestCombo[i] = Math.max(progress.bestCombo[i] || 0, result.maxCombo);
    progress.unlocked = Math.max(progress.unlocked, Math.min(10, i + 2));
    saveProgress();
    return result;
  }

  function showWin() {
    if (!state || state.status !== 'won') return;
    $('result-card').classList.remove('lose');
    $('result-card').classList.add('win');
    $('win-content').classList.remove('hidden');
    $('lose-content').classList.add('hidden');
    var result = R.result(state);
    $('win-level').textContent = '第 ' + (state.levelIndex + 1) + ' 关 · ' + (state.level.name || '测试局面');
    $('win-stars').textContent = starsText(result.stars);
    $('win-stars').dataset.count = result.stars;
    $('win-combo').textContent = result.maxCombo;
    $('win-ammo').textContent = result.remaining;
    $('win-score').textContent = result.score;
    $('win-star2').className = 'star-condition ' + (result.maxCombo >= 3 ? 'met' : '');
    $('win-star3').className = 'star-condition ' + (result.maxCombo >= 5 && result.remaining >= 1 ? 'met' : '');
    $('btn-next').classList.toggle('hidden', state.levelIndex >= 9);
    showModal('result-card');
    autoplayResults.push({
      level: state.levelIndex + 1,
      win: true,
      stars: result.stars,
      remaining: result.remaining,
      maxCombo: result.maxCombo,
      shots: result.shotsUsed,
      waves: state.totalWaves,
      waveShots: state.waveShots || [],
      score: result.score,
      elapsedMs: Math.round(performance.now() - levelStartedAt)
    });
    busy = false;
    if (autoplay) setTimeout(runAutoplayNext, fast ? 100 : 650);
  }

  function showLose() {
    if (!state || state.status !== 'lost') return;
    $('result-card').classList.remove('win');
    $('result-card').classList.add('lose');
    $('win-content').classList.add('hidden');
    $('lose-content').classList.remove('hidden');
    $('lose-reason').textContent = state.lossReason === 'line' ? '有僵尸越过了红线。每 2 发下压 1 格，下次优先处理最逼近防线的目标。' : '弹药用尽，场上仍有僵尸。优先用同色子弹击杀，异色只会让目标踉跄。';
    var canRevive = !state.reviveUsed;
    $('btn-revive').classList.toggle('hidden', !canRevive);
    $('revive-note').textContent = canRevive ? '演示复活 / 免费：弹药 +3，非冰冻僵尸后退 2 格；每关限一次。未接入真实广告。' : '本关演示复活已使用，请重试或选关。';
    showModal('result-card');
    autoplayResults.push({ level: state.levelIndex + 1, win: false, reason: state.lossReason, remaining: 0, maxCombo: state.maxCombo });
    busy = false;
    autoplayDone = true;
    autoplayRunning = false;
  }

  function revive() {
    if (!state || !R.revive(state)) return;
    audio.revive();
    renderer.setState(state);
    renderer.handleEvents(state.lastEvents);
    hideModal();
    busy = false;
    paused = false;
    updateHUD();
    Platform.vibrate([20, 30, 20]);
  }

  function pauseGame() {
    if (screen !== 'battle' || paused || !state || (state.status !== 'playing' && !(state.status === 'wave-clear' && wavePending))) return;
    paused = true;
    $('pause-level').textContent = '第 ' + (state.levelIndex + 1) + ' 关';
    showModal('pause-card');
  }
  function resumeGame() {
    paused = false;
    hideModal();
    lastTime = performance.now();
    if (wavePending && state && state.status === 'wave-clear') {
      clearTimeout(waveTimer);
      waveTimer = setTimeout(function () {
        if (!state || state.status !== 'wave-clear' || paused) return;
        var events = R.advanceWave(state);
        waveTimer = 0; wavePending = false; busy = false;
        $('wave-announce').classList.add('hidden');
        renderer.resetVisuals(); renderer.setState(state);
        if (events) { renderer.handleEvents(events); audio.events(events); }
        updateHUD();
      }, fast ? 260 : 900);
    }
  }
  function restartLevel() { clearTimeout(resultTimer); beginLevel(state ? state.levelIndex : selectedLevel, true); }
  function goLevels() { clearTimeout(resultTimer); clearTimeout(waveTimer); clearTimeout(tutorialTimer); renderLevels(); setScreen('levels'); }
  function goMenu() { clearTimeout(resultTimer); clearTimeout(waveTimer); clearTimeout(tutorialTimer); renderMenu(); setScreen('menu'); }

  function toggleMute() {
    audio.setMuted(!audio.muted);
    Platform.storageSet(MUTE_KEY, audio.muted);
    renderMenu();
    $('mute-battle').textContent = audio.muted ? '🔇' : '♪';
    if (!audio.muted) audio.ui();
  }

  function nextLevel() {
    if (!state || state.levelIndex >= 9) return;
    var next = state.levelIndex + 1;
    if (autoplay) beginLevel(next, true);
    else openTarget(next, true);
  }

  var autoplayAdvancing = false;
  async function runAutoplayNext() {
    if (!autoplay || autoplayAdvancing || autoplayDone) return;
    if (!state || state.status !== 'won') return;
    var next = state.levelIndex + 1;
    if (state.levelIndex >= runStart + runCount - 1 || next >= 10) {
      autoplayDone = true; autoplayRunning = false; window.__autoplayDone = true;
      window.__autoplayResults = autoplayResults.slice();
      return;
    }
    autoplayAdvancing = true;
    await wait(fast ? 60 : 350);
    beginLevel(next, true);
    autoplayAdvancing = false;
    await runSolutionForCurrent();
  }

  async function runSolutionForCurrent() {
    if (!state) return;
    var solution = SOLUTIONS[String(state.levelIndex)];
    if (!solution || !solution.waves) { autoplayDone = true; return; }
    for (var wave = 0; wave < solution.waves.length; wave++) {
      for (var i = 0; i < solution.waves[wave].length; i++) {
        while (busy) await wait(30);
        if (state.status !== 'playing') break;
        playerShoot(solution.waves[wave][i]);
        await wait(fast ? 55 : 360);
      }
      // 等待真实波间提示与 advanceWave，不允许把下一波动作打到空场。
      var deadline = Date.now() + 4000;
      while (state.waveIndex < wave + 1 && Date.now() < deadline) await wait(40);
      if (state.status === 'lost' || Date.now() >= deadline) break;
    }
  }

  async function startAutoplay() {
    if (autoplayRunning) return;
    autoplayRunning = true;
    autoplayDone = false;
    autoplayResults = [];
    beginLevel(runStart, true);
    await wait(150);
    await runSolutionForCurrent();
  }

  function generateShareCard() {
    if (!state) throw new Error('没有可分享的战绩');
    var result = R.result(state) || {
      stars: 0,
      maxCombo: state.maxCombo,
      remaining: R.remainingAmmo(state),
      score: state.score
    };
    var c = document.createElement('canvas');
    c.width = 540; c.height = 960;
    var g = c.getContext('2d');
    var bg = g.createLinearGradient(0, 0, 0, 960);
    bg.addColorStop(0, '#090516'); bg.addColorStop(0.55, '#241044'); bg.addColorStop(1, '#3b143d');
    g.fillStyle = bg; g.fillRect(0, 0, 540, 960);
    for (var i = 0; i < 32; i++) {
      g.fillStyle = 'rgba(255,255,255,' + (0.1 + (i % 4) * 0.08) + ')';
      g.beginPath(); g.arc((i * 137) % 540, (i * 83) % 520, 1 + i % 2, 0, Math.PI * 2); g.fill();
    }
    g.textAlign = 'center';
    g.font = '900 28px "Microsoft YaHei",sans-serif'; g.fillStyle = '#cbb9ef';
    g.fillText('弹弹消 · 僵尸防线', 270, 82);
    g.font = '900 54px "Microsoft YaHei",sans-serif';
    var title = state.status === 'won' ? '防线守住了！' : '再接再厉！';
    var grad = g.createLinearGradient(0, 130, 0, 205); grad.addColorStop(0, '#fff3b0'); grad.addColorStop(1, '#ff9a4d');
    g.fillStyle = grad; g.fillText(title, 270, 178);
    g.font = '900 25px "Microsoft YaHei",sans-serif'; g.fillStyle = '#e8dcff';
    g.fillText('第 ' + (state.levelIndex + 1) + ' 关 · ' + (state.level.name || '测试局面'), 270, 228);
    if (state.status === 'won') {
      g.font = '900 74px "Microsoft YaHei",sans-serif'; g.fillStyle = '#ffd85c';
      g.shadowColor = '#ffae35'; g.shadowBlur = 24;
      g.fillText('★'.repeat(result.stars) + '☆'.repeat(3 - result.stars), 270, 330);
      g.shadowBlur = 0;
    }
    var cards = [
      ['最高连击', result.maxCombo, '#8ff0ff'],
      ['剩余弹药', result.remaining, '#b7ff9d'],
      ['得分', result.score, '#ffd76a']
    ];
    cards.forEach(function (item, index) {
      var x = 42 + index * 156;
      g.fillStyle = 'rgba(255,255,255,.07)';
      roundRect(g, x, 400, 140, 126, 22); g.fill();
      g.strokeStyle = 'rgba(255,255,255,.13)'; g.stroke();
      g.font = '700 17px "Microsoft YaHei",sans-serif'; g.fillStyle = '#b8a9d5'; g.fillText(item[0], x + 70, 432);
      g.font = '900 38px "Microsoft YaHei",sans-serif'; g.fillStyle = item[2]; g.fillText(String(item[1]), x + 70, 486);
    });
    g.font = '800 24px "Microsoft YaHei",sans-serif'; g.fillStyle = '#f4ecff';
    var sentence = result.maxCombo >= 5 ? '一发成片，连击 ' + result.maxCombo + '！' : result.remaining > 0 ? '弹药还够，防线很稳。' : '最后一发，惊险守住！';
    g.fillText(sentence, 270, 586);
    // 四只原创风格的符号僵尸小像，以共同几何元素绘制，不引用外部素材。
    for (var z = 0; z < 4; z++) {
      var x = 111 + z * 106, y = 710;
      g.fillStyle = R.COLOR_HEX[z];
      roundRect(g, x - 31, y - 54, 62, 61, 22); g.fill();
      g.fillStyle = '#1b1230'; roundRect(g, x - 26, y + 7, 52, 54, 17); g.fill();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(x - 11, y - 28, 8, 0, Math.PI * 2); g.arc(x + 12, y - 28, 8, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#24152d'; g.beginPath(); g.arc(x - 9, y - 27, 3.5, 0, Math.PI * 2); g.arc(x + 14, y - 27, 3.5, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff'; g.font = '900 24px "Microsoft YaHei",sans-serif'; g.fillText(R.SYMBOLS[z], x, y + 38);
    }
    g.font = '700 18px "Microsoft YaHei",sans-serif'; g.fillStyle = '#a99ac8';
    g.fillText('左右拖动瞄准 · 松手射击', 270, 858);
    g.fillText('h5 战绩卡 · 真实游戏画面生成', 270, 894);
    var dataUrl = c.toDataURL('image/png');
    return {
      dataUrl: dataUrl,
      meta: { level: state.levelIndex + 1, levelName: state.level.name, stars: result.stars || 0, maxCombo: result.maxCombo, remaining: result.remaining, score: result.score, status: state.status }
    };
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
  }

  function openShare() {
    try {
      var card = generateShareCard();
      $('share-image').src = card.dataUrl;
      $('share-copy').textContent = '第 ' + card.meta.level + ' 关 · ' + (card.meta.stars ? card.meta.stars + ' 星 · ' : '') + '最高连击 ' + card.meta.maxCombo + ' · 剩余弹药 ' + card.meta.remaining;
      showModal('share-card');
      window.__lastShareCard = card;
    } catch (error) {
      $('share-copy').textContent = '战绩图生成失败：' + error.message;
    }
  }
  function downloadShare() {
    var card = window.__lastShareCard || generateShareCard();
    var a = document.createElement('a');
    a.href = card.dataUrl; a.download = '僵尸防线-第' + card.meta.level + '关-' + (card.meta.stars || 0) + '星.png';
    document.body.appendChild(a); a.click(); a.remove();
    $('share-copy').textContent = '战绩图已生成并触发下载；手机上也可长按图片保存。';
  }
  async function nativeShare() {
    var card = window.__lastShareCard || generateShareCard();
    var result = await Platform.share({
      title: '弹弹消：僵尸防线',
      text: '我在第 ' + card.meta.level + ' 关打出 ' + (card.meta.stars || 0) + ' 星，最高连击 ' + card.meta.maxCombo + '！',
      url: location.href
    });
    if (!result.ok && !result.cancelled) {
      $('share-copy').textContent = '当前浏览器不支持系统分享，请保存战绩图或长按图片分享。';
    } else if (result.ok) $('share-copy').textContent = '系统分享已调起。';
  }

  function bindUI() {
    $('btn-start').addEventListener('click', () => { audio.ui(); openTarget(clamp(progress.unlocked - 1, 0, 9)); });
    $('btn-levels').addEventListener('click', () => { audio.ui(); renderLevels(); setScreen('levels'); });
    $('btn-back-menu').addEventListener('click', goMenu);
    $('btn-target-start').addEventListener('click', () => { audio.ui(); beginLevel(selectedLevel, true); });
    $('btn-target-back').addEventListener('click', () => { renderLevels(); setScreen('levels'); });
    $('btn-pause').addEventListener('click', pauseGame);
    $('btn-resume').addEventListener('click', resumeGame);
    $('btn-restart').addEventListener('click', restartLevel);
    $('btn-pause-levels').addEventListener('click', goLevels);
    $('btn-revive').addEventListener('click', revive);
    $('win-retry').addEventListener('click', restartLevel);
    $('lose-retry').addEventListener('click', restartLevel);
    $('btn-win-levels').addEventListener('click', goLevels);
    $('btn-lose-levels').addEventListener('click', goLevels);
    $('btn-next').addEventListener('click', nextLevel);
    $('btn-share').addEventListener('click', openShare);
    $('btn-share-lose').addEventListener('click', openShare);
    $('btn-save-share').addEventListener('click', downloadShare);
    $('btn-native-share').addEventListener('click', nativeShare);
    $('btn-close-share').addEventListener('click', () => showModal('result-card'));
    ['mute-menu', 'mute-battle', 'mute-pause'].forEach(id => $(id).addEventListener('click', toggleMute));
    document.querySelectorAll('button').forEach(button => {
      button.addEventListener('pointerdown', () => audio.unlock());
    });

    canvas.addEventListener('pointerdown', function (event) {
      if (!state || paused || busy || state.status !== 'playing') return;
      if (activePointer !== null) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      audio.unlock();
      var point = eventToLogical(event);
      if (point.y < renderer.layout.boardY - 30) return;
      activePointer = event.pointerId;
      canvas.setPointerCapture(event.pointerId);
      renderer.dragging = true;
      renderer.aimCol = renderer.colFromX(point.x);
      event.preventDefault();
    });
    canvas.addEventListener('pointermove', function (event) {
      if (activePointer !== event.pointerId || !renderer.dragging) return;
      var point = eventToLogical(event);
      renderer.aimCol = renderer.colFromX(point.x);
      event.preventDefault();
    });
    function release(event) {
      if (activePointer !== event.pointerId) return;
      var point = eventToLogical(event);
      renderer.aimCol = renderer.colFromX(point.x);
      activePointer = null;
      renderer.dragging = false;
      if (!paused && !busy) playerShoot(renderer.aimCol);
      event.preventDefault();
    }
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', function (event) {
      if (activePointer === event.pointerId) { activePointer = null; renderer.dragging = false; }
    });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && screen === 'battle' && state && (state.status === 'playing' || state.status === 'wave-clear') && !paused) pauseGame();
      lastTime = performance.now();
    });
    window.addEventListener('blur', function () {
      if (screen === 'battle' && state && (state.status === 'playing' || state.status === 'wave-clear') && !paused && !autoplay) pauseGame();
    });
  }

  function eventToLogical(event) {
    var rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width * renderer.W, y: (event.clientY - rect.top) / rect.height * renderer.H };
  }

  function frame(now) {
    var rawDt = Math.max(0, (now - lastTime) / 1000);
    var dt = Math.min(0.05, rawDt);
    lastTime = now;
    if (!paused) renderer.update(dt);
    renderer.sampleFPS(rawDt);
    renderer.draw();
    requestAnimationFrame(frame);
  }

  function snapshot() {
    if (!state) return null;
    return {
      levelIndex: state.levelIndex,
      status: state.status,
      lossReason: state.lossReason,
      busy: busy,
      paused: paused,
      muted: audio.muted,
      shotIndex: state.shotIndex,
      shotsUsed: state.shotsUsed,
      waveIndex: state.waveIndex,
      totalWaves: state.totalWaves,
      waveShots: state.waveShots || [],
      wavePending: wavePending,
      ammo: R.remainingAmmo(state),
      combo: state.combo,
      maxCombo: state.maxCombo,
      kills: state.kills,
      score: state.score,
      revived: state.revived,
      reviveUsed: state.reviveUsed,
      aimCol: renderer.aimCol,
      queue: state.queue.map(q => ({ color: q.color, kind: q.kind })),
      zombies: state.zombies.filter(z => z.alive).concat((state.deadForDebug || []).map(z => z)).map(z => ({ id: z.id, color: z.color, kind: z.kind, row: z.row, col: z.col, armor: z.armor, ice: z.ice, alive: z.alive })),
      result: R.result(state),
      layout: renderer.layout,
      fps: renderer.fps,
      fpsSamples: renderer.samples.slice()
    };
  }

  // 仅用于自动化和可复现调试；正常玩家不会看到入口。
  window.__zombies = {
    snapshot: snapshot,
    startLevel: function (index, force) { openTarget(clamp(index - 1, 0, 9), !!force); return snapshot(); },
    beginLevel: function (index) { beginLevel(clamp(index - 1, 0, 9), true); return snapshot(); },
    fire: function (col) { var out = playerShoot(col); return out ? { ...out, snapshot: snapshot() } : null; },
    setAim: function (col) { renderer.aimCol = clamp(col, 0, 6); return renderer.aimCol; },
    pause: pauseGame,
    resume: resumeGame,
    revive: revive,
    next: nextLevel,
    restart: restartLevel,
    goMenu: goMenu,
    goLevels: function () { renderLevels(); setScreen('levels'); },
    openShare: openShare,
    shareCard: generateShareCard,
    getShareMeta: function () { return window.__lastShareCard && window.__lastShareCard.meta; },
    loadScenario: function (config) { clearTimeout(resultTimer); clearTimeout(waveTimer); waveTimer = 0; wavePending = false; $('wave-announce').classList.add('hidden'); debugScenario = config; state = R.createState(config, { levelIndex: config.levelIndex || 0 }); state.deadForDebug = []; state.waveShots = new Array(state.totalWaves).fill(0); debugScenario = null; renderer.resetVisuals(); renderer.setState(state); setScreen('battle'); hideModal(); busy = false; paused = false; updateHUD(); return snapshot(); },
    setProgress: function (value) { progress = value; saveProgress(); renderMenu(); renderLevels(); },
    getProgress: function () { return JSON.parse(JSON.stringify(progress)); },
    getAutoplay: function () { return { done: autoplayDone, results: autoplayResults.slice(), running: autoplayRunning }; },
    getLayout: function () { return { logical: { w: renderer.W, h: renderer.H, scale: renderer.scale }, board: renderer.layout, safe: renderer.safe, viewport: { w: innerWidth, h: innerHeight } }; },
    getLastOutcome: function () { return lastOutcome; },
    getRenderStats: function () {
      return {
        particles: renderer.particlePool.filter(p => p.alive).length,
        particleLimit: renderer.particlePool.length,
        texts: renderer.texts.filter(t => t.alive).length,
        projectiles: renderer.projectiles.length,
        dying: renderer.dying.length,
        visuals: renderer.visuals.size,
        slowMotion: renderer.slowMotion,
        hitStop: renderer.hitStop,
        audioEvents: audio.eventCount,
        audioContext: audio.context ? audio.context.state : 'unavailable',
        muted: audio.muted
      };
    }
  };

  // 启动。
  bindUI();
  updateSafeAreas();
  renderer.onResize();
  renderMenu();
  setScreen('menu');
  requestAnimationFrame(frame);
  if (autoplay) setTimeout(startAutoplay, 250);
  window.__gameReady = true;
})();
