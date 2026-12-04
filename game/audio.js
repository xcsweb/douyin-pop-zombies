/* Web Audio 合成音效，无外部音频。 */
(function (global) {
  'use strict';
  function AudioEngine(storage) {
    this.context = null;
    this.master = null;
    this.noiseBuffer = null;
    this.muted = !!storage.getMuted();
    this.lastPlay = {};
    this.eventCount = 0;
    this.lastEvent = null;
  }
  AudioEngine.prototype.unlock = function () {
    if (!this.context) {
      try {
        var Context = global.AudioContext || global.webkitAudioContext;
        if (!Context) return;
        this.context = new Context();
        this.master = this.context.createGain();
        this.master.gain.value = 0.5;
        this.master.connect(this.context.destination);
        var length = Math.floor(this.context.sampleRate * 0.5);
        this.noiseBuffer = this.context.createBuffer(1, length, this.context.sampleRate);
        var data = this.noiseBuffer.getChannelData(0);
        for (var i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      } catch (error) { this.context = null; }
    }
    if (this.context && this.context.state === 'suspended') this.context.resume().catch(function () {});
  };
  AudioEngine.prototype.setMuted = function (muted) {
    this.muted = !!muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
  };
  AudioEngine.prototype.tone = function (freq, duration, type, volume, slide, delay) {
    if (!this.context || this.muted) return;
    var now = this.context.currentTime + (delay || 0);
    var osc = this.context.createOscillator();
    var gain = this.context.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, now);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(35, freq + slide), now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume || 0.06, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain); gain.connect(this.master);
    osc.start(now); osc.stop(now + duration + 0.025);
  };
  AudioEngine.prototype.noise = function (duration, volume, filterFreq, delay) {
    if (!this.context || this.muted || !this.noiseBuffer) return;
    var now = this.context.currentTime + (delay || 0);
    var source = this.context.createBufferSource();
    var filter = this.context.createBiquadFilter();
    var gain = this.context.createGain();
    source.buffer = this.noiseBuffer;
    filter.type = 'lowpass'; filter.frequency.value = filterFreq || 1200;
    gain.gain.setValueAtTime(volume || 0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(filter); filter.connect(gain); gain.connect(this.master);
    source.start(now); source.stop(now + duration);
  };
  AudioEngine.prototype.throttle = function (name, ms) {
    var now = performance.now();
    if (this.lastPlay[name] && now - this.lastPlay[name] < ms) return false;
    this.lastPlay[name] = now;
    return true;
  };
  AudioEngine.prototype.ui = function () { this.unlock(); this.tone(520, 0.06, 'triangle', 0.035, 120); };
  AudioEngine.prototype.shoot = function () { this.noise(0.16, 0.035, 2400); this.tone(220, 0.16, 'triangle', 0.05, 500); };
  AudioEngine.prototype.hit = function () { if (this.throttle('hit', 45)) { this.noise(0.08, 0.055, 900); this.tone(150, 0.09, 'square', 0.035, -50); } };
  AudioEngine.prototype.stagger = function () { this.tone(180, 0.13, 'sawtooth', 0.035, -70); };
  AudioEngine.prototype.breakArmor = function () { this.noise(0.16, 0.075, 3200); this.tone(680, 0.1, 'square', 0.035, -360); };
  AudioEngine.prototype.breakIce = function () { this.noise(0.18, 0.06, 4800); this.tone(1180, 0.13, 'sine', 0.04, 420); };
  AudioEngine.prototype.clear = function (combo) {
    if (!this.throttle('clear', 55)) return;
    var base = 480 + Math.min(combo || 1, 8) * 65;
    this.tone(base, 0.12, 'triangle', 0.05, 180);
    this.tone(base * 1.5, 0.14, 'sine', 0.028, 160, 0.045);
  };
  AudioEngine.prototype.boom = function () { this.noise(0.38, 0.13, 700); this.tone(85, 0.32, 'sawtooth', 0.065, -45); };
  AudioEngine.prototype.split = function () { this.tone(760, 0.12, 'sine', 0.035, 420); };
  AudioEngine.prototype.pierce = function () { this.tone(340, 0.2, 'sawtooth', 0.035, 700); };
  AudioEngine.prototype.danger = function () { if (this.throttle('danger', 850)) this.tone(155, 0.2, 'square', 0.035, -25); };
  AudioEngine.prototype.win = function () { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.055, 0, i * 0.1)); };
  AudioEngine.prototype.lose = function () { [330, 277, 220, 165].forEach((f, i) => this.tone(f, 0.28, 'sine', 0.05, -25, i * 0.13)); };
  AudioEngine.prototype.revive = function () { [262, 392, 523, 784].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.045, 40, i * 0.07)); };
  AudioEngine.prototype.events = function (events) {
    var clearCount = 0;
    events.forEach(event => {
      this.eventCount++;
      this.lastEvent = event.type;
      switch (event.type) {
        case 'shoot': this.shoot(); break;
        case 'same-hit': this.hit(); break;
        case 'stagger': this.stagger(); break;
        case 'break-armor': this.breakArmor(); break;
        case 'break-ice': this.breakIce(); break;
        case 'pierce': this.pierce(); break;
        case 'split': this.split(); break;
        case 'blast': this.boom(); break;
        case 'bomb-blast': if (this.throttle('bomb', 90)) this.boom(); break;
        case 'chain': this.clear(++clearCount + 1); break;
        case 'death': if (event.cause !== 'bomb') this.clear(event.combo); break;
        case 'wave-clear': this.clear(3); this.tone(660, 0.18, 'triangle', 0.04, 220, 0.08); break;
        case 'wave-enter': this.tone(300, 0.18, 'sawtooth', 0.03, -80); break;
        case 'win': this.win(); break;
        case 'line-loss': case 'ammo-loss': this.lose(); break;
      }
    });
  };
  global.ZombieAudio = AudioEngine;
})(window);
