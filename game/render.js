/* 原创 Canvas 纸偶僵尸、霓虹城市与战斗反馈。 */
(function (global) {
  'use strict';
  var R = global.ZombieRules;
  var FONT = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif';

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
  function circle(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); }
  function makeSprite(w, h, draw, resolutionScale) {
    var canvas = document.createElement('canvas');
    var scale = resolutionScale || 2;
    canvas.width = w * scale; canvas.height = h * scale;
    var ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    draw(ctx, w, h);
    return { canvas: canvas, w: w, h: h };
  }

  function Renderer(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.W = 540; this.H = 960; this.scale = 1; this.dpr = 1;
    this.time = 0;
    this.state = null;
    this.screen = 'menu';
    this.aimCol = 3;
    this.dragging = false;
    this.visuals = new Map();
    this.dying = [];
    this.projectiles = [];
    this.particlePool = [];
    for (var pi = 0; pi < 240; pi++) this.particlePool.push({ alive: false });
    this.particleCursor = 0;
    this.texts = [];
    for (var ti = 0; ti < 36; ti++) this.texts.push({ alive: false });
    this.banner = null;
    this.shake = 0;
    this.flash = 0;
    this.dangerPulse = 0;
    this.parallax = 0;
    this.slowMotion = 0;
    this.hitStop = 0;
    this.bg = null;
    this.cityFar = null;
    this.cityNear = null;
    this.vignette = null;
    this.boardCache = null;
    this.boardCacheKey = '';
    this.sprites = [];
    this.particleCursor = 0;
    this.textCursor = 0;
    this.lastTimestamp = 0;
    this.fpsFrames = 0;
    this.fpsTime = 0;
    this.fps = 60;
    this.samples = [];
    this.createSprites();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 120));
  }

  Renderer.prototype.resize = function () {
    var vw = Math.max(320, window.innerWidth);
    var vh = Math.max(480, window.innerHeight);
    this.scale = vh / this.H;
    this.W = clamp(vw / this.scale, 420, 620);
    // 若宽度被截断，按实际宽度重新求 scale，保证横向也完整。
    this.scale = Math.min(vh / this.H, vw / this.W);
    this.H = vh / this.scale;
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    var stage = document.getElementById('stage');
    if (stage) {
      stage.style.width = this.W + 'px';
      stage.style.height = this.H + 'px';
      stage.style.left = Math.round((window.innerWidth - this.W * this.scale) / 2) + 'px';
      stage.style.top = Math.round((window.innerHeight - this.H * this.scale) / 2) + 'px';
      stage.style.transform = 'scale(' + this.scale + ')';
      stage.style.transformOrigin = 'left top';
    }
    this.canvas.style.width = this.W + 'px';
    this.canvas.style.height = this.H + 'px';
    this.canvas.width = Math.round(this.W * this.scale * this.dpr);
    this.canvas.height = Math.round(this.H * this.scale * this.dpr);
    this.ctx.setTransform(this.scale * this.dpr, 0, 0, this.scale * this.dpr, 0, 0);
    this.computeLayout();
    this.buildBackground();
    if (this.onResize) this.onResize(this.layout);
  };

  Renderer.prototype.computeLayout = function () {
    var cell = Math.min(64, (this.W - 56) / R.COLS);
    var gridW = cell * R.COLS;
    var gridX = (this.W - gridW) / 2;
    var gridY = 158;
    var lineY = gridY + cell * R.ROWS;
    var queueY = Math.max(692, lineY + 58);
    queueY = Math.min(queueY, this.H - 250);
    this.layout = {
      cell: cell, gridW: gridW, gridX: gridX, gridY: gridY,
      lineY: lineY, boardX: gridX - 15, boardY: 142,
      boardW: gridW + 30, boardH: cell * R.ROWS + 30,
      queueY: queueY, slingY: this.H - 100,
      centerX: this.W / 2
    };
  };

  Renderer.prototype.xForCol = function (col) {
    return this.layout.gridX + (col + 0.5) * this.layout.cell;
  };
  Renderer.prototype.yForRow = function (row) {
    return this.layout.gridY + (row + 0.5) * this.layout.cell;
  };
  Renderer.prototype.colFromX = function (x) {
    return clamp(Math.floor((x - this.layout.gridX) / this.layout.cell), 0, R.COLS - 1);
  };
  Renderer.prototype.eventPoint = function (event) {
    return { x: this.xForCol(event.col == null ? this.aimCol : event.col), y: this.yForRow(event.row == null ? 5 : event.row) };
  };

  Renderer.prototype.createSprites = function () {
    for (var c = 0; c < 4; c++) {
      (function (colorIndex, palette) {
        var head = makeSprite(64, 64, function (g) {
          g.translate(32, 32);
          g.fillStyle = palette.dark;
          g.strokeStyle = '#160f24'; g.lineWidth = 3;
          rr(g, -19, -22, 38, 42, 15); g.fill(); g.stroke();
          g.fillStyle = palette.base;
          rr(g, -17, -22, 34, 37, 13); g.fill();
          // 不对称的发际线与补丁，强化原创纸偶轮廓。
          g.beginPath(); g.moveTo(-16, -16); g.lineTo(-8, -25); g.lineTo(-2, -17);
          g.lineTo(5, -24); g.lineTo(16, -15); g.closePath();
          g.fillStyle = palette.dark; g.fill();
          g.fillStyle = '#f8fbff';
          circle(g, -8, -6, 6.5); g.fill(); circle(g, 9, -7, 7); g.fill();
          g.fillStyle = '#24152d';
          circle(g, -6.5, -5.5, 3); g.fill(); circle(g, 10.5, -6.5, 3.2); g.fill();
          g.strokeStyle = '#3b1d36'; g.lineWidth = 2.5;
          g.beginPath(); g.moveTo(-6, 9); g.quadraticCurveTo(1, 5, 9, 10); g.stroke();
          g.fillStyle = '#fff4d8';
          g.fillRect(-3, 8, 4, 4); g.fillRect(4, 8, 4, 4);
          g.fillStyle = palette.light;
          g.globalAlpha = 0.55; circle(g, -10, -15, 3); g.fill(); g.globalAlpha = 1;
        });
        var torso = makeSprite(56, 54, function (g) {
          g.translate(28, 27);
          g.fillStyle = '#1b1430'; g.strokeStyle = '#160f24'; g.lineWidth = 3;
          rr(g, -18, -20, 36, 40, 12); g.fill(); g.stroke();
          g.fillStyle = palette.dark;
          rr(g, -16, -19, 32, 36, 10); g.fill();
          g.fillStyle = 'rgba(10,7,22,.72)';
          circle(g, 0, 4, 12); g.fill();
          g.strokeStyle = palette.base; g.lineWidth = 2; g.stroke();
          g.fillStyle = palette.light;
          g.font = '900 17px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText(R.SYMBOLS[colorIndex], 0, 5);
          g.fillStyle = palette.light;
          g.fillRect(-10, -15, 8, 3);
        });
        var arm = makeSprite(24, 46, function (g) {
          g.translate(12, 8);
          g.strokeStyle = '#170f25'; g.lineWidth = 11; g.lineCap = 'round';
          g.beginPath(); g.moveTo(0, 0); g.lineTo(3, 25); g.stroke();
          g.strokeStyle = palette.base; g.lineWidth = 7;
          g.beginPath(); g.moveTo(0, 0); g.lineTo(3, 24); g.stroke();
          g.fillStyle = '#b9c7d7'; circle(g, 3, 29, 5); g.fill();
        });
        var leg = makeSprite(26, 42, function (g) {
          g.translate(13, 6);
          g.strokeStyle = '#170f25'; g.lineWidth = 12; g.lineCap = 'round';
          g.beginPath(); g.moveTo(0, 0); g.lineTo(-1, 23); g.stroke();
          g.strokeStyle = palette.dark; g.lineWidth = 8;
          g.beginPath(); g.moveTo(0, 0); g.lineTo(-1, 22); g.stroke();
          g.fillStyle = '#201a31'; rr(g, -8, 23, 17, 8, 4); g.fill();
        });
        this.sprites[colorIndex] = { head: head, torso: torso, arm: arm, leg: leg };
      }).call(this, c, {
        base: R.COLOR_HEX[c],
        light: ['#ffc0ca', '#fff0a6', '#b7dcff', '#baf7d2'][c],
        dark: ['#b92f4b', '#bd8b16', '#2369bd', '#238d55'][c]
      });
    }
  };

  Renderer.prototype.buildBackground = function () {
    var W = this.W, H = this.H;
    this.bg = makeSprite(W, H, function (g) {
      var sky = g.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, '#070512'); sky.addColorStop(0.45, '#150b2e'); sky.addColorStop(1, '#28103d');
      g.fillStyle = sky; g.fillRect(0, 0, W, H);
      var glow = g.createRadialGradient(W * 0.15, 140, 10, W * 0.15, 140, W * 0.7);
      glow.addColorStop(0, 'rgba(255,61,154,.22)'); glow.addColorStop(1, 'rgba(255,61,154,0)');
      g.fillStyle = glow; g.fillRect(0, 0, W, H);
      glow = g.createRadialGradient(W * 0.92, 390, 20, W * 0.92, 390, W * 0.65);
      glow.addColorStop(0, 'rgba(42,173,255,.16)'); glow.addColorStop(1, 'rgba(42,173,255,0)');
      g.fillStyle = glow; g.fillRect(0, 0, W, H);
      // 星尘固定生成，不随帧随机。
      for (var i = 0; i < 54; i++) {
        var x = ((i * 89 + 37) % 997) / 997 * W;
        var y = ((i * 53 + 11) % 421) / 421 * 470;
        g.globalAlpha = 0.18 + (i % 5) * 0.1;
        g.fillStyle = i % 7 === 0 ? '#ff9bd0' : '#c8e8ff';
        circle(g, x, y, i % 4 === 0 ? 1.7 : 1); g.fill();
      }
      g.globalAlpha = 1;
      var moonX = W * 0.79, moonY = 104;
      g.fillStyle = 'rgba(255,218,164,.8)'; circle(g, moonX, moonY, 27); g.fill();
      g.fillStyle = '#150b2e'; circle(g, moonX + 11, moonY - 8, 25); g.fill();
    });
    this.cityFar = this.makeCityLayer(0.45, '#17102e', 590, 120, 17);
    this.cityNear = this.makeCityLayer(0.8, '#0d091d', 650, 92, 31);
    this.vignette = makeSprite(W, H, function (g) {
      var gradient = g.createRadialGradient(W / 2, H * 0.45, W * 0.25, W / 2, H * 0.45, H * 0.72);
      gradient.addColorStop(0, 'rgba(0,0,0,0)'); gradient.addColorStop(1, 'rgba(2,1,8,.55)');
      g.fillStyle = gradient; g.fillRect(0, 0, W, H);
    }, 1);
    this.boardCacheKey = '';
  };

  Renderer.prototype.makeCityLayer = function (alpha, color, baseY, maxH, seed) {
    var W = this.W;
    var layer = makeSprite(W, 260, function (g) {
      g.globalAlpha = alpha;
      g.fillStyle = color;
      var x = -20;
      var i = 0;
      while (x < W + 30) {
        var w = 30 + ((i * 19 + seed) % 42);
        var h = 40 + ((i * 37 + seed * 3) % maxH);
        var y = baseY - h - 500;
        g.fillRect(x, y, w, h + 260);
        // 霓虹窗格。
        for (var wy = y + 14; wy < baseY - 10; wy += 18) {
          for (var wx = x + 8; wx < x + w - 7; wx += 13) {
            if ((wx + wy + i) % 4 === 0) {
              g.fillStyle = i % 3 === 0 ? 'rgba(255,91,164,.38)' : 'rgba(80,205,255,.32)';
              g.fillRect(wx, wy, 4, 6);
              g.fillStyle = color;
            }
          }
        }
        x += w + 7 + (i % 3) * 5; i++;
      }
    });
    return layer;
  };

  Renderer.prototype.setBackground = function (screen) { this.screen = screen; };
  Renderer.prototype.setState = function (state) {
    this.state = state;
    this.aimCol = clamp(this.aimCol, 0, R.COLS - 1);
    var ids = new Set();
    state.zombies.forEach(z => {
      ids.add(z.id);
      if (!this.visuals.has(z.id)) {
        this.visuals.set(z.id, { row: z.row - 0.8, fromRow: z.row - 0.8, toRow: z.row, moveT: 0, seed: z.seed, hit: 0, stagger: 0, born: 0 });
      }
    });
    for (var key of this.visuals.keys()) if (!ids.has(key)) this.visuals.delete(key);
  };
  Renderer.prototype.resetVisuals = function () {
    this.visuals.clear(); this.dying.length = 0; this.projectiles.length = 0;
    this.particlePool.forEach(p => { p.alive = false; });
    this.texts.forEach(t => { t.alive = false; });
    this.banner = null;
    this.shake = 0; this.flash = 0;
  };

  Renderer.prototype.addText = function (x, y, text, color, size) {
    var t = this.texts[this.textCursor % this.texts.length]; this.textCursor++;
    t.alive = true; t.x = x; t.y = y; t.text = text; t.color = color || '#fff';
    t.size = size || 19; t.life = 1.05; t.maxLife = 1.05; t.vy = -42;
  };
  Renderer.prototype.spawnParticle = function (x, y, vx, vy, life, size, color, gravity, shape) {
    var p = null;
    for (var i = 0; i < this.particlePool.length; i++) {
      var candidate = this.particlePool[(this.particleCursor + i) % this.particlePool.length];
      if (!candidate.alive) { p = candidate; this.particleCursor = (this.particleCursor + i + 1) % 240; break; }
    }
    if (!p) { p = this.particlePool[this.particleCursor]; this.particleCursor = (this.particleCursor + 1) % 240; }
    p.alive = true; p.x = x; p.y = y; p.vx = vx; p.vy = vy;
    p.life = life; p.maxLife = life; p.size = size; p.color = color;
    p.gravity = gravity == null ? 460 : gravity; p.shape = shape || 'circle';
    p.rot = Math.random() * 6.28; p.vr = (Math.random() - 0.5) * 10;
  };
  Renderer.prototype.burst = function (x, y, color, count, speed) {
    for (var i = 0; i < count; i++) {
      var a = Math.random() * Math.PI * 2;
      var sp = speed * (0.35 + Math.random() * 0.75);
      this.spawnParticle(x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.35 + Math.random() * 0.4, 2 + Math.random() * 4, color, 520, i % 3 ? 'circle' : 'rect');
    }
  };
  Renderer.prototype.ring = function (x, y, color) {
    for (var i = 0; i < 16; i++) {
      var a = i / 16 * Math.PI * 2;
      this.spawnParticle(x, y, Math.cos(a) * 145, Math.sin(a) * 145, 0.35, 3, color, 0);
    }
  };

  Renderer.prototype.handleEvents = function (events) {
    var self = this;
    var deaths = events.filter(function (event) { return event.type === 'death'; });
    var firstDeath = deaths.length ? deaths[0].id : null;
    var lastDeath = deaths.length ? deaths[deaths.length - 1].id : null;
    events.forEach(function (event) {
      var point = self.eventPoint(event);
      var color = event.color == null ? '#fff' : R.COLOR_HEX[event.color];
      if (event.type === 'same-hit' || event.type === 'blast' || event.type === 'pierce') {
        self.ring(point.x, point.y, event.type === 'blast' ? '#ffd27a' : color);
        self.shake = Math.max(self.shake, event.type === 'blast' ? 15 : 5);
        self.hitStop = Math.max(self.hitStop, event.type === 'blast' ? 0.07 : 0.025);
      }
      if (event.type === 'death') {
        self.burst(point.x, point.y, color, 12, 145);
        if (deaths.length <= 3 || event.id === firstDeath || event.id === lastDeath) {
          self.addText(point.x, point.y - 20, '+100', '#ffe8a3', 18);
        }
        self.dying.push({ event: event, life: 0.45, maxLife: 0.45 });
        if (self.dying.length > 40) self.dying.shift();
      }
      if (event.type === 'stagger') {
        var v = self.visuals.get(event.id);
        if (v) { v.stagger = 0.45; v.hit = 0.25; }
        self.addText(point.x, point.y - 34, '踉跄', '#dce8ff', 18);
        self.burst(point.x, point.y, '#b7c8e8', 5, 70);
      }
      if (event.type === 'break-armor') {
        self.addText(point.x, point.y - 36, '破甲！', '#e8f1ff', 21);
        self.burst(point.x, point.y - 18, '#c5d2e5', 13, 150); self.shake = Math.max(self.shake, 7);
      }
      if (event.type === 'break-ice') {
        self.addText(point.x, point.y - 36, '破冰 · 本回合不动', '#a9f2ff', 18);
        self.burst(point.x, point.y, '#a5efff', 14, 140);
      }
      if (event.type === 'freeze-hold' && event.id) {
        // 只在头顶显示简短状态，避免每发都产生大量重复飘字。
      }
      if (event.type === 'bomb-blast') {
        self.burst(point.x, point.y, '#ff9d45', 28, 280);
        self.ring(point.x, point.y, '#ffe09a'); self.shake = 19; self.flash = Math.max(self.flash, 0.32);
        self.addText(point.x, point.y - 30, '轰！', '#ffd36b', 30);
      }
      if (event.type === 'chain') {
        self.addText(self.W / 2, 250, '连锁 ×' + event.chain, '#8ff0ff', 30);
        self.shake = Math.max(self.shake, 7);
      }
      if (event.type === 'line-loss') {
        self.shake = 22; self.flash = 0.25;
        self.addText(self.W / 2, self.layout.lineY - 50, '防线被突破！', '#ff8095', 28);
      }
      if (event.type === 'ammo-loss') self.addText(self.W / 2, 420, '弹尽援绝', '#ffb0bd', 28);
      if (event.type === 'win') {
        self.flash = 0.22; self.slowMotion = 0.9; self.banner = { text: '清 场 ！', sub: '防线守住了', life: 1.2, maxLife: 1.2, color: '#ffe27a' };
        for (var i = 0; i < 70; i++) {
          self.spawnParticle(40 + Math.random() * (self.W - 80), -20, (Math.random() - 0.5) * 80, 90 + Math.random() * 160, 1.4 + Math.random(), 4 + Math.random() * 4, R.COLOR_HEX[i % 4], 150, 'rect');
        }
      }
    });
  };

  Renderer.prototype.comboBanner = function (kills, combo) {
    if (kills >= 2) {
      this.banner = { text: '连击 ×' + Math.max(combo, kills), sub: kills >= 5 ? '漂亮的一大片！' : '同色清群', life: 0.95, maxLife: 0.95, color: '#8ff0ff' };
    }
  };

  Renderer.prototype.launch = function (col, shot) {
    var x = this.xForCol(col);
    var target = R.lowestAtColumn(this.state, col);
    var targetY = target ? this.yForRow(target.row) : this.layout.gridY - 20;
    this.projectiles.push({ col, x, y: this.layout.slingY - 42, startY: this.layout.slingY - 42, targetY, t: 0, duration: shot.kind === 'split' ? 0.19 : 0.24, kind: shot.kind, color: shot.color, split: false });
  };

  Renderer.prototype.update = function (dt) {
    if (this.hitStop > 0) { this.hitStop = Math.max(0, this.hitStop - dt); dt = 0; }
    if (this.slowMotion > 0) { this.slowMotion = Math.max(0, this.slowMotion - dt); dt *= 0.42; }
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 34);
    this.flash = Math.max(0, this.flash - dt * 1.8);
    this.parallax = lerp(this.parallax, (this.aimCol - 3) * 3, dt * 2);
    if (this.banner) { this.banner.life -= dt; if (this.banner.life <= 0) this.banner = null; }
    if (this.state) {
      this.state.zombies.forEach(z => {
        var v = this.visuals.get(z.id);
        if (!v) return;
        if (v.toRow !== z.row) {
          v.fromRow = v.row; v.toRow = z.row; v.moveT = 0;
        }
        if (v.moveT < 1) {
          v.moveT = Math.min(1, v.moveT + dt * 5.2);
          v.row = lerp(v.fromRow, v.toRow, 1 - Math.pow(1 - v.moveT, 3));
        } else v.row = z.row;
        v.hit = Math.max(0, v.hit - dt);
        v.stagger = Math.max(0, v.stagger - dt);
      });
    }
    for (var i = this.dying.length - 1; i >= 0; i--) {
      this.dying[i].life -= dt;
      if (this.dying[i].life <= 0) this.dying.splice(i, 1);
    }
    for (var p = 0; p < this.particlePool.length; p++) {
      var q = this.particlePool[p];
      if (!q.alive) continue;
      q.life -= dt;
      if (q.life <= 0) { q.alive = false; continue; }
      q.vy += q.gravity * dt; q.vx *= 0.985; q.vy *= 0.99;
      q.x += q.vx * dt; q.y += q.vy * dt; q.rot += q.vr * dt;
    }
    for (var t = 0; t < this.texts.length; t++) {
      var item = this.texts[t];
      if (!item.alive) continue;
      item.life -= dt;
      if (item.life <= 0) { item.alive = false; continue; }
      item.y += item.vy * dt; item.vy *= 0.96;
    }
    for (var b = this.projectiles.length - 1; b >= 0; b--) {
      var projectile = this.projectiles[b];
      projectile.t += dt;
      if (!projectile.split && projectile.t >= projectile.duration && projectile.kind === 'split') {
        projectile.split = true; projectile.t = 0; projectile.duration = 0.17;
      }
      if (projectile.split) {
        if (!projectile.children) {
          projectile.children = [-1, 0, 1].map(offset => ({ col: projectile.col + offset, x: this.xForCol(clamp(projectile.col + offset, 0, 6)), y: projectile.y, color: projectile.color }));
        }
        projectile.children.forEach(child => { child.y -= 950 * dt; });
      } else {
        var progress = clamp(projectile.t / projectile.duration, 0, 1);
        projectile.y = lerp(projectile.startY, projectile.targetY, progress);
      }
      if (projectile.t > projectile.duration + 0.12) this.projectiles.splice(b, 1);
    }
  };

  Renderer.prototype.draw = function () {
    var ctx = this.ctx;
    ctx.setTransform(this.scale * this.dpr, 0, 0, this.scale * this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);
    if (this.bg) ctx.drawImage(this.bg.canvas, 0, 0, this.W, this.H);
    this.drawCity(ctx);
    var sx = 0, sy = 0;
    if (this.shake > 0.2) { sx = (Math.random() - 0.5) * this.shake; sy = (Math.random() - 0.5) * this.shake; }
    ctx.save(); ctx.translate(sx, sy);
    if (this.screen === 'menu') this.drawMenuScene(ctx);
    else if (this.screen === 'levels') {
      ctx.fillStyle = 'rgba(6,3,16,.38)'; ctx.fillRect(0, 0, this.W, this.H);
    } else if (this.state) this.drawBattle(ctx);
    this.drawParticles(ctx);
    this.drawTexts(ctx);
    this.drawBanner(ctx);
    ctx.restore();
    if (this.flash > 0) {
      ctx.fillStyle = 'rgba(255,244,220,' + (this.flash * 0.45) + ')';
      ctx.fillRect(0, 0, this.W, this.H);
    }
    this.drawVignette(ctx);
  };

  Renderer.prototype.drawCity = function (ctx) {
    if (!this.cityFar || !this.cityNear) return;
    var base = this.layout.lineY;
    ctx.save();
    ctx.globalAlpha = 0.72;
    var farH = 260 * (this.W / this.cityFar.w);
    ctx.drawImage(this.cityFar.canvas, -this.parallax, base - 330, this.W, farH);
    ctx.globalAlpha = 0.9;
    var nearH = 260 * (this.W / this.cityNear.w);
    ctx.drawImage(this.cityNear.canvas, -this.parallax * 1.8, base - 245, this.W, nearH);
    ctx.restore();
  };

  Renderer.prototype.drawVignette = function (ctx) {
    if (this.vignette) ctx.drawImage(this.vignette.canvas, 0, 0, this.W, this.H);
  };

  Renderer.prototype.drawMenuScene = function (ctx) {
    var t = this.time;
    var center = this.W / 2;
    ctx.save();
    ctx.translate(center, 390);
    var ring = ctx.createRadialGradient(0, 20, 20, 0, 20, 190);
    ring.addColorStop(0, 'rgba(143,91,255,.25)'); ring.addColorStop(1, 'rgba(143,91,255,0)');
    ctx.fillStyle = ring; ctx.fillRect(-220, -190, 440, 400);
    ctx.strokeStyle = 'rgba(168,133,255,.25)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(0, 100, 170, 44, 0, 0, Math.PI * 2); ctx.stroke();
    var positions = [[-112, 30, 0.9, 0], [0, -4, 1.16, 1], [112, 34, 0.88, 2], [-55, 88, 0.72, 3]];
    for (var i = 0; i < positions.length; i++) {
      var p = positions[i];
      var bounce = Math.sin(t * 2 + i * 1.4) * 4;
      this.drawZombie(ctx, { id: 'menu' + i, color: p[3], kind: i === 1 ? 'bucket' : i === 2 ? 'frozen' : i === 3 ? 'bomb' : 'normal', seed: i * 0.23, armor: i === 1 ? 1 : 0, ice: i === 2 ? 1 : 0 }, p[0], p[1] + bounce, p[2], 1, { row: 0, stagger: 0, hit: 0 });
    }
    ctx.restore();
    // 菜单底部的四色符号条。
    for (var c = 0; c < 4; c++) {
      var x = center + (c - 1.5) * 62;
      ctx.fillStyle = 'rgba(255,255,255,.055)';
      rr(ctx, x - 23, 526, 46, 42, 13); ctx.fill();
      ctx.strokeStyle = R.COLOR_HEX[c] + '88'; ctx.stroke();
      ctx.fillStyle = R.COLOR_HEX[c]; ctx.font = '900 22px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(R.SYMBOLS[c], x, 548);
    }
  };

  Renderer.prototype.drawBattle = function (ctx) {
    var L = this.layout;
    var danger = this.state.zombies.some(z => z.row >= 6);
    var key = [this.W, this.H, L.gridX, L.gridY, L.cell].join(',');
    if (!this.boardCache || this.boardCacheKey !== key) {
      this.boardCache = [0, 1].map(function (isDanger) {
        return makeSprite(this.W, this.H, function (g) { this.drawBoard(g, !!isDanger, true); }.bind(this), 1);
      }, this);
      this.boardCacheKey = key;
    }
    var cached = this.boardCache[danger ? 1 : 0];
    ctx.drawImage(cached.canvas, 0, 0, this.W, this.H);
    this.drawAim(ctx);
    var self = this;
    var sorted = this.state.zombies.slice().sort((a, b) => a.row - b.row || a.col - b.col);
    sorted.forEach(z => {
      var v = self.visuals.get(z.id);
      if (!v) return;
      var x = self.xForCol(z.col);
      var y = self.yForRow(v.row);
      var scale = L.cell / 62;
      var alpha = 1;
      if (v.row >= 7) scale *= 1.05;
      self.drawZombie(ctx, z, x, y, scale, alpha, v);
    });
    this.dying.forEach(d => {
      var event = d.event;
      var progress = 1 - d.life / d.maxLife;
      var z = { id: 'dying' + event.id, color: event.color, kind: event.kind, seed: (event.id % 17) / 17, armor: 0, ice: 0 };
      var x = this.xForCol(event.col), y = this.yForRow(event.row);
      ctx.save(); ctx.globalAlpha = 1 - progress;
      this.drawZombie(ctx, z, x, y - progress * 24, L.cell / 62 * (1 - progress * 0.35), 1, { row: 0, stagger: 0, hit: 1 });
      ctx.restore();
    });
    this.drawProjectiles(ctx);
    this.drawSling(ctx);
    if (danger) this.drawDangerOverlay(ctx);
  };

  Renderer.prototype.drawBoard = function (ctx, danger, caching) {
    var L = this.layout;
    ctx.save();
    var gradient = ctx.createLinearGradient(0, L.boardY, 0, L.lineY + 15);
    gradient.addColorStop(0, 'rgba(30,20,62,.88)'); gradient.addColorStop(1, 'rgba(8,6,22,.94)');
    ctx.fillStyle = gradient;
    rr(ctx, L.boardX, L.boardY, L.boardW, L.boardH, 24); ctx.fill();
    ctx.strokeStyle = danger ? 'rgba(255,80,110,.58)' : 'rgba(147,118,255,.34)';
    ctx.lineWidth = 1.5; ctx.stroke();
    ctx.strokeStyle = 'rgba(112,218,255,.45)';
    ctx.beginPath(); ctx.moveTo(L.boardX + 28, L.boardY + 1); ctx.lineTo(L.boardX + L.boardW - 28, L.boardY + 1); ctx.stroke();
    for (var r = 0; r < R.ROWS; r++) {
      for (var c = 0; c < R.COLS; c++) {
        var x = L.gridX + c * L.cell + 2;
        var y = L.gridY + r * L.cell + 2;
        ctx.fillStyle = (r + c) % 2 ? 'rgba(255,255,255,.027)' : 'rgba(255,255,255,.045)';
        rr(ctx, x, y, L.cell - 4, L.cell - 4, 11); ctx.fill();
        if (r === 7) {
          ctx.fillStyle = 'rgba(255,45,80,' + (0.045 + (danger && !caching ? 0.045 * Math.sin(this.time * 6) : danger ? 0.025 : 0)) + ')';
          rr(ctx, x, y, L.cell - 4, L.cell - 4, 11); ctx.fill();
        }
      }
    }
    // 防线红线位于第 8 格下缘。
    var pulse = caching && danger ? 0.8 : 0.65 + Math.sin(this.time * (danger ? 8 : 3)) * 0.25;
    ctx.strokeStyle = danger ? 'rgba(255,66,94,' + pulse + ')' : 'rgba(255,83,111,.58)';
    ctx.lineWidth = danger ? 4 : 3;
    ctx.shadowColor = '#ff385c'; ctx.shadowBlur = danger ? 16 : 8;
    ctx.beginPath(); ctx.moveTo(L.boardX + 10, L.lineY); ctx.lineTo(L.boardX + L.boardW - 10, L.lineY); ctx.stroke();
    ctx.shadowBlur = 0;
    var labelW = 66;
    ctx.fillStyle = danger ? '#76152b' : 'rgba(65,12,29,.88)';
    rr(ctx, L.boardX + L.boardW - labelW - 4, L.lineY - 25, labelW, 20, 8); ctx.fill();
    ctx.strokeStyle = 'rgba(255,111,135,.65)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#ff9caf'; ctx.font = '900 11px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('防 线', L.boardX + L.boardW - labelW / 2 - 4, L.lineY - 15);
    ctx.restore();
  };

  Renderer.prototype.drawAim = function (ctx) {
    if (this.screen !== 'battle' || !this.state || this.state.status !== 'playing') return;
    var preview = R.previewShot(this.state, this.aimCol);
    var L = this.layout;
    var x = this.xForCol(this.aimCol);
    var shot = preview.shot;
    if (!shot) return;
    ctx.save();
    ctx.strokeStyle = R.COLOR_HEX[shot.color] + 'aa';
    ctx.lineWidth = 2; ctx.setLineDash([5, 10]); ctx.lineDashOffset = -this.time * 30;
    ctx.beginPath(); ctx.moveTo(x, L.slingY - 56); ctx.lineTo(x, L.gridY - 8); ctx.stroke();
    ctx.setLineDash([]);
    // 落点箭头。
    ctx.fillStyle = R.COLOR_HEX[shot.color];
    ctx.beginPath(); ctx.moveTo(x, L.gridY - 10); ctx.lineTo(x - 7, L.gridY - 21); ctx.lineTo(x + 7, L.gridY - 21); ctx.closePath(); ctx.fill();
    if (preview.highlights.length) {
      var ids = new Set(preview.highlights);
      this.state.zombies.forEach(z => {
        if (!ids.has(z.id)) return;
        var v = this.visuals.get(z.id); if (!v) return;
        var hx = this.xForCol(z.col), hy = this.yForRow(v.row);
        var pulse = 0.55 + Math.sin(this.time * 7) * 0.25;
        ctx.strokeStyle = 'rgba(255,255,255,' + pulse + ')'; ctx.lineWidth = 3;
        rr(ctx, hx - L.cell / 2 + 3, hy - L.cell / 2 + 3, L.cell - 6, L.cell - 6, 13); ctx.stroke();
        ctx.fillStyle = R.COLOR_HEX[z.color] + '22'; ctx.fill();
      });
      var count = preview.highlights.length;
      var label = shot.kind === 'blast' ? '3×3 同色 ' + count : shot.kind === 'pierce' ? '贯穿同色 ' + count : '可消 ' + count;
      ctx.font = '900 15px ' + FONT; ctx.textAlign = 'center';
      var tw = ctx.measureText(label).width + 22;
      var ly = Math.max(L.gridY + 4, (preview.target ? this.yForRow(preview.target.row) - L.cell * 0.8 : L.gridY + 4));
      ctx.fillStyle = 'rgba(8,6,20,.88)'; rr(ctx, x - tw / 2, ly - 15, tw, 27, 10); ctx.fill();
      ctx.strokeStyle = R.COLOR_HEX[shot.color]; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(label, x, ly - 1);
    } else if (preview.target) {
      var target = R.byId(this.state, preview.target.id);
      if (target) {
        var ty = this.yForRow(target.row);
        ctx.strokeStyle = 'rgba(255,255,255,.42)'; ctx.lineWidth = 2;
        circle(ctx, x, ty, L.cell * 0.39 + Math.sin(this.time * 5) * 2); ctx.stroke();
      }
    }
    ctx.restore();
  };

  Renderer.prototype.drawZombie = function (ctx, z, x, y, scale, alpha, v) {
    var set = this.sprites[z.color] || this.sprites[0];
    var walk = Math.sin(this.time * 4.6 + (z.seed || 0) * 6.28);
    var frozen = z.ice > 0;
    var stagger = v && v.stagger > 0 ? Math.sin((1 - v.stagger / 0.45) * Math.PI * 3) * 7 : 0;
    var hit = v && v.hit > 0;
    ctx.save();
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.translate(x + stagger, y + Math.abs(walk) * -1.5);
    ctx.scale(scale, scale);
    ctx.rotate(stagger * 0.012 + Math.sin(this.time * 2 + (z.seed || 0) * 4) * 0.018);
    // 地面阴影。
    ctx.fillStyle = 'rgba(0,0,0,.36)';
    ctx.beginPath(); ctx.ellipse(0, 25, 22, 7, 0, 0, Math.PI * 2); ctx.fill();
    var legSwing = frozen ? 0 : walk * 0.32;
    this.drawPart(ctx, set.leg, -13, 8, legSwing);
    this.drawPart(ctx, set.leg, 12, 8, -legSwing);
    this.drawPart(ctx, set.arm, -24, -10, -0.18 - (frozen ? 0 : walk * 0.16));
    this.drawPart(ctx, set.arm, 20, -10, 0.18 + (frozen ? 0 : walk * 0.16));
    this.drawPart(ctx, set.torso, -28, -17, 0);
    this.drawPart(ctx, set.head, -32, -43, frozen ? 0 : Math.sin(this.time * 2.4 + z.seed) * 0.035);
    if (z.kind === 'bucket' && z.armor > 0) this.drawBucket(ctx);
    if (z.kind === 'bomb') this.drawFuse(ctx, z);
    if (z.ice > 0) this.drawIce(ctx);
    this.drawStatusBadge(ctx, z);
    if (hit) {
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = '#fff'; circle(ctx, 0, -10, 27); ctx.fill();
    }
    ctx.restore();
  };

  Renderer.prototype.drawPart = function (ctx, part, x, y, rotation) {
    ctx.save(); ctx.translate(x + part.w / 2, y + part.h / 2); ctx.rotate(rotation || 0);
    ctx.drawImage(part.canvas, -part.w / 2, -part.h / 2, part.w, part.h);
    ctx.restore();
  };
  Renderer.prototype.drawBucket = function (ctx) {
    ctx.save(); ctx.translate(1, -43); ctx.rotate(-0.09);
    var metal = ctx.createLinearGradient(-19, 0, 19, 0);
    metal.addColorStop(0, '#78869e'); metal.addColorStop(0.45, '#e5edf8'); metal.addColorStop(1, '#8b99b1');
    ctx.fillStyle = metal; ctx.strokeStyle = '#46536c'; ctx.lineWidth = 2.5;
    rr(ctx, -19, -10, 38, 20, 5); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#aab7cb'; rr(ctx, -22, 5, 44, 7, 3); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.fillRect(-13, -6, 5, 11);
    ctx.restore();
  };
  Renderer.prototype.drawIce = function (ctx) {
    ctx.save();
    ctx.fillStyle = 'rgba(105,218,255,.16)';
    ctx.strokeStyle = 'rgba(181,246,255,.88)'; ctx.lineWidth = 2;
    rr(ctx, -28, -47, 56, 75, 15); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-20, -35); ctx.lineTo(-9, -18); ctx.lineTo(-16, -4); ctx.moveTo(19, -26); ctx.lineTo(10, -8); ctx.lineTo(20, 9); ctx.strokeStyle = 'rgba(220,252,255,.65)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = '#e9fcff'; ctx.font = '900 11px ' + FONT; ctx.textAlign = 'center';
    ctx.fillText('❄', 0, -49);
    ctx.restore();
  };
  Renderer.prototype.drawFuse = function (ctx, z) {
    ctx.save();
    ctx.strokeStyle = '#3b2730'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(10, -40); ctx.quadraticCurveTo(23, -51, 19, -58); ctx.stroke();
    var flicker = 4 + Math.sin(this.time * 13 + z.seed * 9) * 2;
    ctx.fillStyle = '#ffb63d'; circle(ctx, 19, -59, flicker); ctx.fill();
    ctx.fillStyle = '#fff3b0'; circle(ctx, 19, -59, flicker * 0.45); ctx.fill();
    ctx.restore();
  };
  Renderer.prototype.drawStatusBadge = function (ctx, z) {
    var label = z.kind === 'bucket' ? (z.armor > 0 ? '甲' : '破') : z.kind === 'frozen' ? (z.ice > 0 ? '冰' : '碎') : z.kind === 'bomb' ? '爆' : '';
    if (!label) return;
    var x = 22, y = -38;
    ctx.fillStyle = z.kind === 'bomb' ? '#5a1c20' : z.kind === 'frozen' ? '#123e5b' : '#252038';
    ctx.strokeStyle = z.kind === 'bomb' ? '#ff9d50' : z.kind === 'frozen' ? '#9fefff' : '#c8d3e5';
    ctx.lineWidth = 1.4;
    circle(ctx, x, y, 9); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = '900 10px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, x, y + 0.5);
  };

  Renderer.prototype.drawSling = function (ctx) {
    if (this.screen !== 'battle') return;
    var L = this.layout;
    var x = this.xForCol(this.aimCol), y = L.slingY;
    var shot = this.state && R.currentShot(this.state);
    ctx.save();
    // 底部定位轨道。
    ctx.strokeStyle = 'rgba(177,151,255,.16)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(40, y + 38); ctx.lineTo(this.W - 40, y + 38); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.font = '700 12px ' + FONT; ctx.textAlign = 'center';
    ctx.fillText('左右拖动定位 · 松手垂直发射', this.W / 2, y + 62);
    // 弹弓底座。
    ctx.strokeStyle = '#2a1730'; ctx.lineWidth = 15; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y + 27); ctx.lineTo(x, y - 8); ctx.stroke();
    ctx.strokeStyle = '#a46a54'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.moveTo(x, y + 27); ctx.lineTo(x, y - 8); ctx.stroke();
    ctx.strokeStyle = '#2a1730'; ctx.lineWidth = 12;
    ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x - 19, y - 35); ctx.moveTo(x, y - 5); ctx.lineTo(x + 19, y - 35); ctx.stroke();
    ctx.strokeStyle = '#c98a68'; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x - 19, y - 35); ctx.moveTo(x, y - 5); ctx.lineTo(x + 19, y - 35); ctx.stroke();
    if (shot && this.state.status === 'playing' && !this.projectiles.length) {
      ctx.strokeStyle = 'rgba(255,224,180,.8)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x - 19, y - 35); ctx.lineTo(x, y - 30); ctx.lineTo(x + 19, y - 35); ctx.stroke();
      this.drawBird(ctx, x, y - 31, 15, shot);
    }
    ctx.restore();
  };

  Renderer.prototype.drawBird = function (ctx, x, y, r, shot) {
    var color = R.COLOR_HEX[shot.color];
    ctx.save(); ctx.translate(x, y);
    if (shot.kind === 'blast') {
      ctx.fillStyle = '#292436'; circle(ctx, 0, 0, r + 2); ctx.fill();
      ctx.strokeStyle = '#ffb35c'; ctx.lineWidth = 2; ctx.stroke();
      ctx.strokeStyle = '#ffcf72'; ctx.beginPath(); ctx.moveTo(7, -12); ctx.quadraticCurveTo(16, -22, 11, -25); ctx.stroke();
      ctx.fillStyle = '#ffb13d'; circle(ctx, 12, -25, 3.5 + Math.sin(this.time * 12)); ctx.fill();
    } else if (shot.kind === 'pierce') {
      ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(0, -r - 4); ctx.lineTo(r, r); ctx.lineTo(0, r * 0.55); ctx.lineTo(-r, r); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#e9f6ff'; ctx.lineWidth = 2; ctx.stroke();
    } else if (shot.kind === 'split') {
      ctx.fillStyle = '#d9f3ff'; ctx.beginPath(); ctx.moveTo(0, -r - 3); ctx.lineTo(r, r); ctx.lineTo(0, r * 0.5); ctx.lineTo(-r, r); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#58bfff'; ctx.lineWidth = 2; ctx.stroke();
    } else {
      ctx.fillStyle = color; circle(ctx, 0, 0, r); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.fillStyle = '#fff'; circle(ctx, -4, -3, 4); ctx.fill(); circle(ctx, 5, -3, 4); ctx.fill();
    ctx.fillStyle = '#21152c'; circle(ctx, -3, -3, 1.8); ctx.fill(); circle(ctx, 6, -3, 1.8); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = '900 11px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (shot.kind === 'normal') ctx.fillText(R.SYMBOLS[shot.color], 0, 6);
    ctx.restore();
  };

  Renderer.prototype.drawProjectiles = function (ctx) {
    var self = this;
    this.projectiles.forEach(p => {
      if (p.children) p.children.forEach(child => self.drawBird(ctx, child.x, child.y, 11, { color: p.color, kind: 'normal' }));
      else this.drawBird(ctx, p.x, p.y, 14, { color: p.color, kind: p.kind });
    });
  };

  Renderer.prototype.drawDangerOverlay = function (ctx) {
    var L = this.layout;
    var alpha = 0.08 + Math.sin(this.time * 7) * 0.035;
    var gradient = ctx.createLinearGradient(0, L.lineY - 150, 0, L.lineY + 10);
    gradient.addColorStop(0, 'rgba(255,30,70,0)'); gradient.addColorStop(1, 'rgba(255,30,70,' + alpha + ')');
    ctx.fillStyle = gradient;
    rr(ctx, L.boardX, L.boardY, L.boardW, L.boardH, 24); ctx.fill();
  };

  Renderer.prototype.drawParticles = function (ctx) {
    this.particlePool.forEach(p => {
      if (!p.alive) return;
      var alpha = clamp(p.life / p.maxLife, 0, 1);
      ctx.globalAlpha = alpha; ctx.fillStyle = p.color;
      if (p.shape === 'rect') {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65); ctx.restore();
      } else { circle(ctx, p.x, p.y, p.size * alpha); ctx.fill(); }
    });
    ctx.globalAlpha = 1;
  };
  Renderer.prototype.drawTexts = function (ctx) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    this.texts.forEach(t => {
      if (!t.alive) return;
      var alpha = clamp(t.life / t.maxLife * 1.6, 0, 1);
      ctx.globalAlpha = alpha;
      ctx.font = '900 ' + t.size + 'px ' + FONT;
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(15,7,26,.85)';
      ctx.strokeText(t.text, t.x, t.y); ctx.fillStyle = t.color; ctx.fillText(t.text, t.x, t.y);
    });
    ctx.globalAlpha = 1;
  };
  Renderer.prototype.drawBanner = function (ctx) {
    if (!this.banner) return;
    var b = this.banner;
    var progress = 1 - b.life / b.maxLife;
    var alpha = progress < 0.15 ? progress / 0.15 : clamp(b.life / 0.25, 0, 1);
    var scale = 0.85 + Math.min(1, progress * 6) * 0.15;
    ctx.save(); ctx.globalAlpha = alpha; ctx.translate(this.W / 2, 286); ctx.scale(scale, scale);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '900 48px ' + FONT; ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(20,8,35,.9)';
    ctx.strokeText(b.text, 0, 0); ctx.fillStyle = b.color; ctx.fillText(b.text, 0, 0);
    ctx.font = '800 17px ' + FONT; ctx.lineWidth = 4;
    ctx.strokeText(b.sub, 0, 39); ctx.fillStyle = '#f3ecff'; ctx.fillText(b.sub, 0, 39);
    ctx.restore();
  };

  Renderer.prototype.sampleFPS = function (dt) {
    this.fpsFrames++; this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsTime);
      this.samples.push(this.fps);
      if (this.samples.length > 120) this.samples.shift();
      this.fpsFrames = 0; this.fpsTime = 0;
    }
  };

  global.ZombieRenderer = Renderer;
})(window);
