/* 《弹弹消：僵尸防线》确定性规则内核。无 DOM、无随机数。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ZombieRules = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var COLS = 7;
  var ROWS = 8;
  var LINE_ROW = ROWS; // 第 8 格下缘的红线；进入线外第 9 个位置即败，无额外缓冲。
  var PUSH_EVERY = 2; // 每 2 发僵尸下压 1 格，给玩家足够时间瞄准和击杀。
  var COLOR_KEYS = ['r', 'y', 'b', 'g'];
  var COLOR_NAMES = ['红', '黄', '蓝', '绿'];
  var SYMBOLS = ['●', '◆', '▲', '✚'];
  var COLOR_HEX = ['#ff5d73', '#ffd34d', '#48a9ff', '#53df8b'];
  var DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  // 普通：r/y/b/g；铁桶：大写 R/Y/B/G；冰冻：ir/iy/ib/ig；炸弹：xr/xy/xb/xg。
  var LEVELS = [
    {
      name: '第一道防线', subtitle: '同色连通，一发清群',
      tip: '左右拖动弹弓，松手向上发射',
      queue: ['r', 'r', 'r'],
      rows: [
        '.......', '.......', '.......',
        '..rrr..', '...r...', '...r...', '.......', '.......'
      ]
    },
    {
      name: '双色街区', subtitle: '换个颜色，继续清场',
      tip: '同色清群，异色只让目标踉跄',
      queue: ['r', 'y', 'r', 'y'],
      rows: [
        '.......', '.......', '.......',
        '.rr.yy.', '.rr.yy.', '.rr.yy.', '.......', '.......'
      ]
    },
    {
      name: '铁桶贯穿', subtitle: '穿透弹 · 先破甲再消灭',
      tip: '穿透弹会沿当前列结算所有同色目标',
      queue: ['pierce:r', 'r', 'y', 'y', 'r'],
      rows: [
        '.......', '.......', '.......',
        '...R...', '.yy.r..', '.yy....', '.......', '.......'
      ]
    },
    {
      name: '冰封小径', subtitle: '冰冻僵尸本回合不下压',
      tip: '同色命中先破冰；破冰后就会继续前进',
      queue: ['b', 'b', 'r', 'b'],
      rows: [
        '.......', '.......', '.......',
        ['.', '.', '.', 'ib', '.', '.', '.'],
        ['.', '.', '.', 'b', '.', 'r', '.'],
        ['.', '.', 'b', '.', '.', 'r', '.'], '.......', '.......'
      ]
    },
    {
      name: '爆裂商圈', subtitle: '爆炸弹 · 命中点 3×3',
      tip: '爆炸弹清除范围内同色，并破坏铁桶与冰壳',
      queue: ['blast:r', 'r', 'y', 'b'],
      rows: [
        '.......', '.......', '.......',
        ['.', 'r', 'r', 'y', '.', '.', 'b'],
        ['r', 'R', 'r', 'y', 'y', '.', '.'],
        ['.', 'r', 'r', '.', '.', '.', '.'], '.......', '.......'
      ]
    },
    {
      name: '一分为三', subtitle: '分裂弹 · 左中右三路',
      tip: '分裂弹一次攻击三列，只消耗一发弹药',
      queue: ['split:y', 'b', 'y', 'r'],
      rows: [
        '.......', '.......', '.......',
        '..yby..', '..y.y..', '..y.y..', '.......', '.......'
      ]
    },
    {
      name: '火药桶危机', subtitle: '炸弹连锁 · 无视颜色',
      tip: '炸弹被消灭时，会引发 3×3 无视颜色爆炸',
      queue: ['r', 'y', 'b', 'g', 'r'],
      rows: [
        '.......', '.......', '.......',
        ['.', '.', 'r', 'xb', '.', '.', '.'],
        ['.', '.', 'r', 'xy', 'g', '.', '.'],
        ['.', '.', 'b', 'g', 'g', '.', '.'], '.......', '.......'
      ]
    },
    {
      name: '四色混编', subtitle: '看清颜色与腹部符号',
      tip: '异色不会清群，被命中的僵尸本回合不下压',
      queue: ['r', 'y', 'b', 'g', 'r', 'y', 'b'],
      rows: [
        '.......', '.......', '.......',
        '.rybg..', '.rybg..', '.......', '.......', '.......'
      ]
    },
    {
      name: '极寒重压', subtitle: '铁桶、冰冻与炸弹',
      tip: '优先处理逼近红线的目标，冻结能争取一回合',
      queue: ['b', 'pierce:b', 'r', 'blast:y', 'g', 'y', 'r', 'b'],
      rows: [
        '.......', '.......', '.......',
        ['.', 'ib', 'b', 'R', 'xy', '.', '.'],
        ['.', 'b', 'b', 'r', 'g', 'g', '.'],
        '.......', '.......', '.......'
      ]
    },
    {
      name: '最终防线', subtitle: '全部机制 · 守住城市',
      tip: '连击不会在同色击杀后中断；空枪或无击杀会断连',
      queue: ['split:r', 'pierce:y', 'blast:b', 'r', 'y', 'b', 'g', 'r', 'y', 'g'],
      rows: [
        '.......', '.......', '.......',
        ['.', 'r', 'y', 'b', 'g', '.', '.'],
        ['.', 'R', 'ib', 'xb', 'y', '.', '.'],
        '.......', '.......', '.......'
      ]
    }
  ];

  // 波次布局使用显式坐标：[颜色, 列, 起始行, 数量, 底部状态]。
  // 同列同色堆一次清除；不同颜色分列，保证每波都有明确的颜色射击顺序。
  function waveGroup(color, col, row, count, kind) {
    var list = [];
    for (var i = 0; i < count; i++) {
      list.push({ color: color, col: col, row: row + i, kind: i === count - 1 && kind ? kind : 'normal' });
    }
    return list;
  }
  function campaignWave(name, queue, groups) {
    var zombies = [];
    groups.forEach(function (g) {
      waveGroup(g[0], g[1], g[2], g[3] || 1, g[4] || 'normal').forEach(function (z) { zombies.push(z); });
    });
    return { name: name, queue: queue, zombies: zombies };
  }
  function createCampaign() {
    return [
      {
        name: '第一道防线', subtitle: '两波来袭 · 一枪消灭一只', tip: '左右拖动瞄准，松手向上射击；每 2 发僵尸下压 1 格',
        waves: [
          campaignWave('第一波', ['r', 'r', 'r', 'r'], [['r', 1, 2, 2], ['r', 3, 2, 2], ['r', 5, 3, 1]]),
          campaignWave('第二波', ['r', 'r', 'r', 'r', 'r'], [['r', 0, 2, 1], ['r', 2, 2, 2], ['r', 4, 2, 1], ['r', 6, 3, 1]])
        ]
      },
      {
        name: '双色街区', subtitle: '两波混编 · 看清颜色队列', tip: '异色只踉跄被命中的目标；优先处理最靠近红线的一列',
        waves: [
          campaignWave('第一波', ['r', 'y', 'b', 'g', 'r', 'y'], [['r', 0, 2, 2], ['y', 2, 2, 1], ['b', 3, 2, 2], ['g', 5, 2, 1], ['r', 6, 2, 1]]),
          campaignWave('第二波', ['y', 'r', 'g', 'b', 'y', 'r'], [['y', 0, 2, 1], ['r', 1, 2, 2], ['g', 3, 2, 1], ['b', 5, 2, 2], ['y', 6, 2, 1]])
        ]
      },
      {
        name: '铁桶贯穿', subtitle: '穿透弹 · 先破甲再消灭', tip: '铁桶需要先破甲；穿透弹可沿当前列攻击所有同色目标',
        waves: [
          campaignWave('第一波', ['pierce:r', 'r', 'y', 'y', 'b', 'g', 'r'], [['r', 3, 1, 2, 'bucket'], ['y', 1, 2, 2], ['y', 5, 2, 2], ['b', 0, 2, 1], ['g', 6, 2, 1]]),
          campaignWave('第二波', ['y', 'y', 'pierce:b', 'b', 'r', 'r', 'g'], [['y', 2, 1, 2, 'bucket'], ['b', 4, 2, 2], ['r', 0, 2, 1], ['r', 6, 2, 1], ['g', 3, 2, 1]])
        ]
      },
      {
        name: '冰封小径', subtitle: '冰冻目标不下压 · 破冰后恢复', tip: '同色命中先破冰；被冻结和刚破冰的目标都会跳过下一次下压',
        waves: [
          campaignWave('第一波', ['b', 'b', 'r', 'r', 'y', 'g', 'b'], [['b', 3, 1, 2, 'frozen'], ['r', 1, 2, 2], ['r', 5, 2, 1], ['y', 0, 2, 1], ['g', 6, 2, 1]]),
          campaignWave('第二波', ['r', 'b', 'b', 'y', 'g', 'r', 'b'], [['b', 2, 1, 2, 'frozen'], ['r', 4, 2, 2], ['y', 0, 2, 1], ['g', 6, 2, 1], ['b', 3, 2, 1]])
        ]
      },
      {
        name: '爆裂商圈', subtitle: '爆炸弹 · 3×3 同色爆破', tip: '爆炸弹清除范围内同色，并破坏铁桶与冰壳；异色仍只踉跄直接目标',
        waves: [
          campaignWave('第一波', ['blast:r', 'r', 'y', 'b', 'g', 'r'], [['r', 3, 2, 2], ['y', 1, 2, 2], ['b', 5, 2, 1], ['g', 0, 2, 1], ['r', 6, 2, 1]]),
          campaignWave('第二波', ['y', 'blast:b', 'b', 'r', 'g', 'y'], [['b', 3, 2, 2], ['y', 1, 1, 2, 'bucket'], ['r', 5, 2, 1], ['g', 0, 2, 1], ['y', 6, 2, 1]])
        ]
      },
      {
        name: '一分为三', subtitle: '三波推进 · 分裂弹左中右', tip: '分裂弹一次攻击三列，只消耗一发；利用它清理相邻三色',
        waves: [
          campaignWave('第一波', ['split:y', 'y', 'b', 'r', 'g', 'y'], [['y', 1, 2, 1], ['b', 3, 2, 2], ['r', 5, 2, 1], ['g', 0, 2, 1], ['y', 6, 2, 1]]),
          campaignWave('第二波', ['r', 'split:b', 'b', 'y', 'g', 'r'], [['r', 1, 2, 2], ['b', 3, 2, 1], ['y', 5, 2, 2], ['g', 0, 2, 1], ['r', 6, 2, 1]]),
          campaignWave('第三波', ['g', 'y', 'split:r', 'r', 'b', 'g'], [['g', 1, 2, 1], ['y', 3, 2, 2], ['r', 5, 2, 1], ['b', 0, 2, 1], ['g', 6, 2, 1]])
        ]
      },
      {
        name: '火药桶危机', subtitle: '三波炸弹 · 连锁无视颜色', tip: '炸弹被消灭时引发 3×3 无视颜色爆炸；让炸弹靠近敌群再引爆',
        waves: [
          campaignWave('第一波', ['r', 'y', 'b', 'g', 'r', 'y'], [['r', 3, 2, 1, 'bomb'], ['y', 2, 2, 2], ['b', 4, 2, 1], ['g', 0, 2, 1], ['r', 6, 2, 1]]),
          campaignWave('第二波', ['b', 'r', 'y', 'g', 'b', 'r'], [['b', 3, 2, 1, 'bomb'], ['r', 2, 2, 1], ['y', 4, 2, 2], ['g', 0, 2, 1], ['b', 6, 2, 1]]),
          campaignWave('第三波', ['y', 'g', 'r', 'b', 'y', 'g'], [['y', 3, 2, 1, 'bomb'], ['g', 2, 2, 2], ['r', 4, 2, 1], ['b', 0, 2, 1], ['g', 6, 2, 1]])
        ]
      },
      {
        name: '四色混编', subtitle: '三波四色 · 规划弹丸顺序', tip: '颜色与腹部符号同时显示；不要把弹药浪费在无关列',
        waves: [
          campaignWave('第一波', ['r', 'y', 'b', 'g', 'r', 'y'], [['r', 0, 2, 2], ['y', 2, 2, 1], ['b', 3, 2, 2], ['g', 5, 2, 1], ['r', 6, 2, 1]]),
          campaignWave('第二波', ['g', 'b', 'y', 'r', 'g', 'b'], [['g', 0, 2, 1], ['b', 1, 2, 2], ['y', 3, 2, 1], ['r', 5, 2, 2], ['g', 6, 2, 1]]),
          campaignWave('第三波', ['y', 'r', 'g', 'b', 'y', 'r'], [['y', 0, 2, 1], ['r', 2, 2, 2], ['g', 3, 2, 1], ['b', 5, 2, 2], ['y', 6, 2, 1]])
        ]
      },
      {
        name: '极寒重压', subtitle: '三波高压 · 铁桶与炸弹混编', tip: '优先处理逼近红线的目标；冰壳能争取回合，炸弹能打开缺口',
        waves: [
          campaignWave('第一波', ['b', 'b', 'r', 'r', 'r', 'y', 'g'], [['b', 3, 1, 2, 'frozen'], ['r', 1, 2, 2, 'bucket'], ['y', 2, 2, 1], ['g', 5, 2, 1]]),
          campaignWave('第二波', ['pierce:b', 'b', 'r', 'blast:y', 'g', 'y'], [['b', 4, 1, 2, 'bucket'], ['r', 1, 2, 1, 'bomb'], ['y', 3, 2, 2], ['g', 0, 2, 1]]),
          campaignWave('第三波', ['r', 'b', 'y', 'g', 'r', 'b', 'y'], [['r', 3, 1, 2, 'frozen'], ['b', 1, 2, 2], ['y', 5, 2, 1, 'bomb'], ['g', 0, 2, 1], ['r', 6, 2, 1]])
        ]
      },
      {
        name: '最终防线', subtitle: '三波总攻 · 全部机制', tip: '保留至少 1 发弹药且最高连击 ≥5 才能拿下三星；清波会保留累计连击',
        waves: [
          campaignWave('第一波', ['split:r', 'y', 'b', 'g', 'y'], [['r', 2, 2, 2], ['y', 4, 2, 1], ['b', 5, 2, 2], ['g', 0, 2, 1], ['y', 6, 2, 1]]),
          campaignWave('第二波', ['pierce:y', 'y', 'blast:b', 'b', 'r', 'g', 'y'], [['y', 3, 1, 2, 'bucket'], ['b', 1, 2, 2], ['r', 5, 2, 1], ['g', 0, 2, 1], ['y', 6, 2, 1]]),
          campaignWave('第三波', ['r', 'r', 'b', 'g', 'y', 'r'], [['r', 3, 1, 2, 'frozen'], ['b', 1, 2, 1, 'bomb'], ['g', 5, 2, 2], ['y', 0, 2, 1], ['r', 6, 2, 1]])
        ]
      }
    ];
  }
  // 一枪一个后，每波弹药必须覆盖该波所有僵尸的颜色需求：
  // 普通/炸弹 1 发，铁桶/冰冻需要先破甲/破冰再击杀，共 2 发。
  function requiredAmmoForWave(wave) {
    var need = [0, 0, 0, 0];
    (wave.zombies || []).forEach(function (z) {
      var cost = z.kind === 'bucket' || z.kind === 'frozen' ? 2 : 1;
      need[colorIndex(z.color)] += cost;
    });
    return need;
  }
  function ensureWaveAmmo(wave) {
    var need = requiredAmmoForWave(wave);
    var have = [0, 0, 0, 0];
    (wave.queue || []).forEach(function (item) {
      have[shotFromString(item).color]++;
    });
    for (var c = 0; c < 4; c++) {
      for (var i = have[c]; i < need[c]; i++) wave.queue.push(COLOR_KEYS[c]);
    }
    // 额外留 1 发同色余量，保证满连击时仍有机会拿到三星。
    var best = 0;
    for (var k = 1; k < 4; k++) if (need[k] > need[best]) best = k;
    wave.queue.push(COLOR_KEYS[best]);
    return wave;
  }

  // 上方旧单波数值仅保留作调整参考；正式关卡全部使用 CAMPAIGN_LEVELS。
  var CAMPAIGN_LEVELS = createCampaign();
  CAMPAIGN_LEVELS.forEach(function (level) {
    level.waves.forEach(ensureWaveAmmo);
  });
  LEVELS = CAMPAIGN_LEVELS;

  // 按单元格词法解析，空格只用于可读性，不改变列数。
  function parseRow(row) {
    if (Array.isArray(row)) return row.slice();
    var tokens = row.match(/i[rybg]|x[rybg]|[RYBG]|[rybg]|\./g);
    if (!tokens || tokens.length !== COLS || tokens.join('').length !== row.replace(/\s+/g, '').length) {
      throw new Error('无法识别的布局行（必须恰好 7 格）: ' + row + '；识别为 ' + (tokens ? tokens.length : 0) + ' 格');
    }
    return tokens;
  }

  function shotFromString(value, fallbackColor) {
    if (value && typeof value === 'object') {
      return { color: colorIndex(value.color), kind: value.kind || 'normal' };
    }
    var text = String(value || 'r');
    var parts = text.split(':');
    var kind = parts.length === 2 ? parts[0] : 'normal';
    var colorToken = parts.length === 2 ? parts[1] : parts[0];
    return { color: colorIndex(colorToken, fallbackColor), kind: kind };
  }

  function colorIndex(token, fallback) {
    if (typeof token === 'number' && token >= 0 && token < 4) return token;
    var key = String(token == null ? '' : token).toLowerCase();
    if (key === 'red') return 0;
    if (key === 'yellow') return 1;
    if (key === 'blue') return 2;
    if (key === 'green') return 3;
    var index = COLOR_KEYS.indexOf(key);
    return index >= 0 ? index : (fallback == null ? 0 : fallback);
  }

  function parseToken(token, row, col, id) {
    if (!token || token === '.') return null;
    var kind = 'normal';
    var colorToken = token;
    if (/^[RYBG]$/.test(token)) {
      kind = 'bucket';
      colorToken = token.toLowerCase();
    } else if (/^i[rybg]$/.test(token)) {
      kind = 'frozen';
      colorToken = token.charAt(1);
    } else if (/^x[rybg]$/.test(token)) {
      kind = 'bomb';
      colorToken = token.charAt(1);
    } else if (!/^[rybg]$/.test(token)) {
      throw new Error('未知僵尸布局 token: ' + token);
    }
    var z = {
      id: id,
      color: colorIndex(colorToken),
      kind: kind,
      row: row,
      col: col,
      alive: true,
      armor: kind === 'bucket' ? 1 : 0,
      ice: kind === 'frozen' ? 1 : 0,
      seed: ((id * 37) % 101) / 101
    };
    return z;
  }

  function parseShots(level) {
    var queue = (level.queue || level.shots || []).map(function (shot) {
      return shotFromString(shot);
    });
    if (!queue.length && level.ammo) {
      for (var i = 0; i < level.ammo; i++) queue.push({ color: i % 4, kind: 'normal' });
    }
    return queue;
  }

  function buildZombies(wave, firstId) {
    var zombies = [];
    var id = firstId;
    function addCopy(z) {
      var copy = {
        id: id++, color: colorIndex(z.color), kind: z.kind || 'normal',
        row: z.row, col: z.col, alive: true,
        armor: z.armor == null ? (z.kind === 'bucket' ? 1 : 0) : z.armor,
        ice: z.ice == null ? (z.kind === 'frozen' ? 1 : 0) : z.ice,
        seed: z.seed == null ? ((id * 37) % 101) / 101 : z.seed
      };
      validateCell(copy.row, copy.col);
      zombies.push(copy);
    }
    if (wave.zombies) {
      wave.zombies.forEach(addCopy);
    } else if (wave.spawn) {
      wave.spawn.forEach(function (entry) {
        var parts = String(entry).split('@');
        var position = parts[1].split(',');
        var z = parseToken(parts[0], Number(position[0]), Number(position[1]), id);
        if (z) { zombies.push(z); id++; }
      });
    } else {
      if (!wave.rows || wave.rows.length !== ROWS) throw new Error('每波必须有 8 行或 spawn 列表');
      wave.rows.forEach(function (rowText, row) {
        var tokens = parseRow(rowText);
        if (tokens.length !== COLS) throw new Error('关卡每行必须有 7 列: ' + rowText);
        tokens.forEach(function (token, col) {
          var z = parseToken(token, row, col, id);
          if (z) { zombies.push(z); id++; }
        });
      });
    }
    return { zombies: zombies, nextId: id };
  }

  function createState(config, options) {
    options = options || {};
    var levelIndex = options.levelIndex == null ? 0 : options.levelIndex;
    var level = config || LEVELS[levelIndex] || LEVELS[0];
    var waves = level.waves && level.waves.length ? level.waves : [{
      name: level.name, queue: level.queue || level.shots, zombies: level.zombies, rows: level.rows, ammo: level.ammo
    }];
    var state = {
      levelIndex: levelIndex,
      level: level,
      waves: waves,
      waveIndex: 0,
      totalWaves: waves.length,
      zombies: [],
      nextId: 1,
      queue: parseShots(waves[0]),
      shotIndex: 0,
      status: 'playing',
      lossReason: null,
      score: 0,
      combo: 0,
      maxCombo: 0,
      kills: 0,
      shotsUsed: 0,
      chainCount: 0,
      revived: false,
      reviveUsed: false,
      lastEvents: [],
      lastShotKills: 0,
      lastPath: null,
      rngState: options.seed || 1
    };
    var built = buildZombies(waves[0], state.nextId);
    state.zombies = built.zombies;
    state.nextId = built.nextId;
    return state;
  }

  function advanceWave(state) {
    if (!state || state.status !== 'wave-clear' || state.waveIndex >= state.totalWaves - 1) return null;
    var events = [];
    state.waveIndex++;
    var wave = state.waves[state.waveIndex];
    var built = buildZombies(wave, state.nextId);
    state.zombies = built.zombies;
    state.nextId = built.nextId;
    state.queue = state.queue.concat(parseShots(wave));
    state.status = 'playing';
    state.lossReason = null;
    state.lastShotKills = 0;
    emit(events, 'wave-enter', state.zombies[0], {
      wave: state.waveIndex + 1,
      totalWaves: state.totalWaves,
      supplied: parseShots(wave).length
    });
    if (!currentShot(state)) {
      state.status = 'lost';
      state.lossReason = 'ammo';
      emit(events, 'ammo-loss', null, { text: '下一波没有补给弹丸' });
    }
    state.lastEvents = events;
    return events;
  }

  function totalAmmo(level) {
    if (!level) return 0;
    if (!level.waves) return (level.queue || level.shots || []).length;
    return level.waves.reduce(function (sum, wave) { return sum + parseShots(wave).length; }, 0);
  }

  function totalZombies(level) {
    if (!level) return 0;
    if (!level.waves) return level.zombies ? level.zombies.length : createState(level).zombies.length;
    return level.waves.reduce(function (sum, wave) {
      if (wave.spawn) return sum + wave.spawn.length;
      if (wave.zombies) return sum + wave.zombies.length;
      return sum + createState({ waves: [wave] }).zombies.length;
    }, 0);
  }

  function validateCell(row, col) {
    if (row < 0 || row >= ROWS || col < 0 || col >= COLS) {
      throw new Error('僵尸坐标越界: ' + row + ',' + col);
    }
  }

  function cloneState(state) {
    var copy = JSON.parse(JSON.stringify({
      zombies: state.zombies.filter(function (z) { return z.alive; }),
      queue: state.queue,
      shotIndex: state.shotIndex,
      status: state.status,
      lossReason: state.lossReason,
      score: state.score,
      combo: state.combo,
      maxCombo: state.maxCombo,
      kills: state.kills,
      shotsUsed: state.shotsUsed,
      chainCount: state.chainCount,
      waveIndex: state.waveIndex,
      totalWaves: state.totalWaves,
      nextId: state.nextId,
      revived: state.revived,
      reviveUsed: state.reviveUsed,
      levelIndex: state.levelIndex
    }));
    copy.level = state.level;
    copy.waves = state.waves;
    copy.lastEvents = [];
    copy.lastShotKills = 0;
    copy.lastPath = null;
    return copy;
  }

  function aliveZombies(state) {
    return state.zombies.filter(function (z) { return z.alive; });
  }

  function at(state, row, col) {
    return state.zombies.filter(function (z) {
      return z.alive && z.row === row && z.col === col;
    });
  }

  function byId(state, id) {
    for (var i = 0; i < state.zombies.length; i++) {
      if (state.zombies[i].id === id) return state.zombies[i];
    }
    return null;
  }

  function remainingAmmo(state) {
    return Math.max(0, state.queue.length - state.shotIndex);
  }

  function currentShot(state) {
    return state.queue[state.shotIndex] || null;
  }

  function isFrozen(z) {
    return z.alive && z.ice > 0;
  }

  function emit(events, type, z, extra) {
    var event = { type: type };
    if (z) {
      event.id = z.id;
      event.row = z.row;
      event.col = z.col;
      event.color = z.color;
      event.kind = z.kind;
    }
    if (extra) Object.keys(extra).forEach(function (key) { event[key] = extra[key]; });
    events.push(event);
    return event;
  }

  function coordinates(state) {
    var map = new Map();
    state.zombies.forEach(function (z) {
      if (!z.alive) return;
      var key = z.row + ':' + z.col;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(z);
    });
    return map;
  }

  // 同色连通群按上下左右连接；同格叠加的僵尸也属于同一组。
  function sameColorGroup(state, start) {
    if (!start || !start.alive) return [];
    var map = coordinates(state);
    var color = start.color;
    var seenCoords = new Set();
    var seenIds = new Set();
    var queue = [[start.row, start.col]];
    seenCoords.add(start.row + ':' + start.col);
    var out = [];
    while (queue.length) {
      var rc = queue.shift();
      var list = map.get(rc[0] + ':' + rc[1]) || [];
      list.forEach(function (z) {
        if (z.color !== color || seenIds.has(z.id)) return;
        seenIds.add(z.id);
        out.push(z);
      });
      DIRS.forEach(function (d) {
        var nr = rc[0] + d[0], nc = rc[1] + d[1];
        var key = nr + ':' + nc;
        if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS || seenCoords.has(key)) return;
        var neighbours = map.get(key) || [];
        if (neighbours.some(function (z) { return z.color === color; })) {
          seenCoords.add(key);
          queue.push([nr, nc]);
        }
      });
    }
    return out;
  }

  function lowestAtColumn(state, col) {
    var list = aliveZombies(state).filter(function (z) { return z.col === col; });
    if (!list.length) return null;
    list.sort(function (a, b) {
      if (b.row !== a.row) return b.row - a.row;
      return a.id - b.id;
    });
    return list[0];
  }

  function previewShot(state, col) {
    var shot = currentShot(state);
    col = clamp(Math.round(col), 0, COLS - 1);
    if (!shot) return { col: col, shot: null, target: null, highlights: [] };
    var target = lowestAtColumn(state, col);
    var highlights = [];
    if (target && target.color === shot.color) {
      if (shot.kind === 'pierce') {
        highlights = aliveZombies(state).filter(function (z) {
          return z.col === col && z.color === shot.color;
        });
      } else if (shot.kind === 'blast') {
        highlights = aliveZombies(state).filter(function (z) {
          return Math.abs(z.row - target.row) <= 1 && Math.abs(z.col - target.col) <= 1 && z.color === shot.color;
        });
      } else if (shot.kind === 'split') {
        [-1, 0, 1].forEach(function (offset) {
          var c = col + offset;
          if (c < 0 || c >= COLS) return;
          var splitTarget = lowestAtColumn(state, c);
          if (splitTarget && splitTarget.color === shot.color) highlights.push(splitTarget);
        });
      } else {
        // 一枪一个：只高亮当前列最靠近防线的那一只。
        highlights = [target];
      }
    }
    return {
      col: col,
      shot: shot,
      target: target ? { id: target.id, row: target.row, col: target.col, color: target.color, kind: target.kind } : null,
      highlights: highlights.map(function (z) { return z.id; })
    };
  }

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function stagger(z, events) {
    if (!z || !z.alive) return;
    z.holdPush = 1; // 被异色命中的目标跳过下一次下压。
    emit(events, 'stagger', z, { text: '踉跄' });
  }

  function killZombie(state, z, events, cause, bombQueue) {
    if (!z.alive) return;
    z.alive = false;
    state.kills++;
    state.combo++;
    if (state.combo > state.maxCombo) state.maxCombo = state.combo;
    state.score += 100 + Math.min(200, state.combo * 10);
    emit(events, 'death', z, { cause: cause || 'hit', combo: state.combo });
    if (z.kind === 'bomb') bombQueue.push(z);
  }

  // 返回 true 表示仍有结构需要下一次同色命中；false 表示已消灭。
  function hitSameColor(state, z, events, bombQueue, cause) {
    if (!z || !z.alive) return false;
    if (z.armor > 0) {
      z.armor = 0;
      emit(events, 'break-armor', z, { text: '破甲' });
      return true;
    }
    if (z.ice > 0) {
      z.ice = 0;
      z.holdPush = 1; // 破冰当次不移动，并跳过下一次下压。
      emit(events, 'break-ice', z, { text: '破冰', frozen: false });
      return true;
    }
    killZombie(state, z, events, cause || 'same', bombQueue);
    return false;
  }

  function detonateBombs(state, events, bombQueue) {
    var guard = 0;
    while (bombQueue.length && guard++ < 80) {
      var bomb = bombQueue.shift();
      emit(events, 'bomb-blast', bomb, { radius: 1, ignoreColor: true });
      var victims = aliveZombies(state).filter(function (z) {
        return Math.abs(z.row - bomb.row) <= 1 && Math.abs(z.col - bomb.col) <= 1;
      });
      victims.forEach(function (z) {
        // 炸弹爆炸无视颜色与状态；其他炸弹会连锁。
        killZombie(state, z, events, 'bomb', bombQueue);
      });
    }
  }

  function directHit(state, target, shot, events, bombQueue) {
    if (!target || !target.alive) return;
    if (shot.kind === 'blast') {
      emit(events, 'blast', target, { row: target.row, col: target.col, radius: 1 });
      var victims = aliveZombies(state).filter(function (z) {
        return Math.abs(z.row - target.row) <= 1 && Math.abs(z.col - target.col) <= 1;
      });
      victims.forEach(function (z) {
        if (z.color === shot.color) {
          hitSameColor(state, z, events, bombQueue, 'blast');
        } else if (z.armor > 0) {
          // 爆炸可破坏范围内的甲/冰结构，但不能击杀异色目标。
          z.armor = 0;
          emit(events, 'break-armor', z, { text: '爆炸破甲' });
        } else if (z.ice > 0) {
          z.ice = 0;
          emit(events, 'break-ice', z, { text: '爆炸破冰', frozen: false });
        }
      });
      // 异色只有直接命中的那只踉跄，不清理周围异色群。
      if (target.alive && target.color !== shot.color) stagger(target, events);
      return;
    }
    if (shot.kind === 'pierce') {
      emit(events, 'pierce', target, { col: target.col });
      var column = aliveZombies(state).filter(function (z) { return z.col === target.col; });
      column.forEach(function (z) {
        if (z.color === shot.color) hitSameColor(state, z, events, bombQueue, 'pierce');
      });
      // 穿透不被异色阻挡；只有最初命中的异色目标踉跄并获得本次免疫。
      if (target.alive && target.color !== shot.color) stagger(target, events);
      return;
    }
    if (target.color === shot.color) {
      emit(events, 'same-hit', target, { groupSize: 1 });
      hitSameColor(state, target, events, bombQueue, 'same');
    } else {
      stagger(target, events);
    }
  }

  function applyGravity(state, events) {
    var movedIds = new Set();
    var affected = {};
    // 只处理本轮新死亡的列与死亡点上方；没有被清除的列不做“沉底重力”。
    events.forEach(function (event) {
      if (event.type === 'death' && !event.gravityHandled) {
        event.gravityHandled = true;
        affected[event.col] = Math.max(affected[event.col] || 0, event.row);
      }
    });
    Object.keys(affected).forEach(function (key) {
      var c = Number(key);
      var boundary = affected[c];
      for (var pass = 0; pass < ROWS; pass++) {
        var moved = false;
        for (var r = boundary - 1; r >= 0; r--) {
          var current = at(state, r, c);
          var below = at(state, r + 1, c);
          if (current.length && below.length === 0) {
            current.sort(function (a, b) { return b.id - a.id; });
            var z = current[0];
            z.row = r + 1;
            movedIds.add(z.id);
            emit(events, 'fall', z, { fromRow: r, toRow: r + 1 });
            moved = true;
          }
        }
        if (!moved) break;
      }
    });
    return movedIds;
  }

  function autoChainOnce(state, events, bombQueue, movedIds) {
    var map = coordinates(state);
    var visited = new Set();
    var groups = [];
    state.zombies.forEach(function (start) {
      if (!start.alive || start.armor > 0 || start.ice > 0 || visited.has(start.id)) return;
      var color = start.color;
      var stack = [start];
      var ids = new Set([start.id]);
      var coordsSeen = new Set([start.row + ':' + start.col]);
      var group = [];
      while (stack.length) {
        var z = stack.pop();
        group.push(z);
        DIRS.forEach(function (d) {
          var nr = z.row + d[0], nc = z.col + d[1];
          var key = nr + ':' + nc;
          if (coordsSeen.has(key)) return;
          var list = map.get(key) || [];
          var matching = list.filter(function (n) {
            return n.alive && n.color === color && n.armor === 0 && n.ice === 0;
          });
          if (matching.length) {
            coordsSeen.add(key);
            matching.forEach(function (n) {
              if (!ids.has(n.id)) { ids.add(n.id); stack.push(n); }
            });
          }
        });
      }
      if (group.length >= 3 && (!movedIds || group.some(function (z) { return movedIds.has(z.id); }))) {
        group.forEach(function (z) { visited.add(z.id); });
        groups.push(group);
      } else {
        group.forEach(function (z) { visited.add(z.id); });
      }
    });
    if (!groups.length) return 0;
    var killed = 0;
    groups.forEach(function (group) {
      emit(events, 'chain', group[0], { size: group.length, chain: state.chainCount + 1 });
      group.forEach(function (z) {
        if (z.alive) {
          killed++;
          killZombie(state, z, events, 'chain', bombQueue);
        }
      });
    });
    state.chainCount++;
    detonateBombs(state, events, bombQueue);
    return killed;
  }

  function settleAfterHit(state, events, bombQueue) {
    var initialFall = applyGravity(state, events);
    for (var i = 0; i < 12; i++) {
      var killed = autoChainOnce(state, events, bombQueue, initialFall);
      detonateBombs(state, events, bombQueue);
      if (!killed) break;
      initialFall = applyGravity(state, events);
      if (!initialFall.size) break;
    }
    applyGravity(state, events);
  }

  function march(state, events) {
    var survivors = aliveZombies(state);
    var crossed = null;
    survivors.forEach(function (z) {
      if (z.holdPush) {
        z.holdPush = 0;
        emit(events, 'stagger-hold', z, { text: '本次不下压' });
        return;
      }
      if (z.ice > 0) {
        emit(events, 'freeze-hold', z, { text: '冰冻 · 不下压' });
        return;
      }
      var from = z.row;
      z.row += 1;
      emit(events, 'march', z, { fromRow: from, toRow: z.row });
      if (z.row >= LINE_ROW && !crossed) crossed = z;
    });
    if (crossed) {
      state.status = 'lost';
      state.lossReason = 'line';
      emit(events, 'line-loss', crossed, { text: '防线被突破' });
      return false;
    }
    return true;
  }

  function finishShot(state, events) {
    state.zombies = state.zombies.filter(function (z) { return z.alive; });
    if (!aliveZombies(state).length) {
      state.zombies = [];
      state.lossReason = null;
      if (state.waveIndex >= state.totalWaves - 1) {
        state.status = 'won';
        emit(events, 'win', null, { remaining: remainingAmmo(state), wave: state.waveIndex + 1 });
      } else {
        state.status = 'wave-clear';
        emit(events, 'wave-clear', null, {
          clearedWave: state.waveIndex + 1,
          nextWave: state.waveIndex + 2,
          totalWaves: state.totalWaves,
          remaining: remainingAmmo(state)
        });
      }
      return;
    }
    var alreadyAtLine = aliveZombies(state).filter(function (z) { return z.row >= LINE_ROW; });
    if (alreadyAtLine.length) {
      state.status = 'lost';
      state.lossReason = 'line';
      emit(events, 'line-loss', alreadyAtLine[0], { text: '踏入红线' });
      return;
    }
    if (state.shotsUsed % PUSH_EVERY === 0) {
      var canContinue = march(state, events);
      if (!canContinue) return;
    }
    if (state.shotIndex >= state.queue.length) {
      state.status = 'lost';
      state.lossReason = 'ammo';
      emit(events, 'ammo-loss', null, { text: '弹尽援绝' });
      return;
    }
    emit(events, 'turn-ready', null, { ammo: remainingAmmo(state) });
  }

  function fire(state, col) {
    if (!state || state.status !== 'playing') return null;
    if (state.shotIndex >= state.queue.length) return null;
    col = clamp(Math.round(col || 0), 0, COLS - 1);
    var shot = currentShot(state);
    var events = [];
    var bombQueue = [];
    var startKills = state.kills;
    state.shotIndex++;
    state.shotsUsed++;
    state.lastShotKills = 0;
    state.chainCount = 0;
    state.lastPath = { col: col, fromRow: ROWS, toRow: 0, shot: shot };
    emit(events, 'shoot', null, { col: col, color: shot.color, kind: shot.kind });

    if (shot.kind === 'split') {
      emit(events, 'split', null, { col: col, row: 6 });
      [-1, 0, 1].forEach(function (offset) {
        var c = col + offset;
        if (c < 0 || c >= COLS) return;
        var target = lowestAtColumn(state, c);
        emit(events, 'split-shot', target, { col: c, offset: offset });
        directHit(state, target, shot, events, bombQueue);
        detonateBombs(state, events, bombQueue);
      });
    } else {
      var target = lowestAtColumn(state, col);
      if (target) directHit(state, target, shot, events, bombQueue);
      else emit(events, 'miss', null, { col: col, text: '未命中' });
      detonateBombs(state, events, bombQueue);
    }

    state.lastShotKills = state.kills - startKills;
    if (state.lastShotKills === 0) state.combo = 0;
    finishShot(state, events);
    state.lastEvents = events;
    return {
      events: events,
      kills: state.lastShotKills,
      status: state.status,
      reason: state.lossReason,
      remaining: remainingAmmo(state),
      maxCombo: state.maxCombo,
      wave: state.waveIndex + 1,
      totalWaves: state.totalWaves
    };
  }

  function revive(state) {
    if (!state || state.status !== 'lost' || state.reviveUsed) return false;
    var color = mostCommonColor(state.zombies);
    var reserve = [
      { color: color, kind: 'normal' },
      { color: (color + 1) % 4, kind: 'normal' },
      { color: color, kind: 'normal' }
    ];
    state.queue = state.queue.concat(reserve);
    state.reviveUsed = true;
    state.revived = true;
    state.status = 'playing';
    state.lossReason = null;
    state.combo = 0;
    state.zombies.forEach(function (z) {
      if (z.alive && z.ice <= 0) {
        var from = z.row;
        z.row = Math.max(0, z.row - 2);
        z.reviveFrom = from;
      }
    });
    state.zombies = state.zombies.filter(function (z) { return z.alive; });
    state.lastEvents = [{ type: 'revive', text: '演示复活 · 弹药 +3 · 后退 2 格' }];
    return true;
  }

  function mostCommonColor(zombies) {
    var counts = [0, 0, 0, 0];
    zombies.forEach(function (z) { if (z.alive) counts[z.color]++; });
    var best = 0;
    for (var i = 1; i < 4; i++) if (counts[i] > counts[best]) best = i;
    return best;
  }

  function starsFor(levelOrIndex, maxCombo, remaining) {
    var stars = 1;
    if (maxCombo >= 3) stars = 2;
    if (maxCombo >= 5 && remaining >= 1) stars = 3;
    return stars;
  }

  function result(state) {
    if (state.status !== 'won') return null;
    var remaining = remainingAmmo(state);
    return {
      win: true,
      stars: starsFor(state.levelIndex, state.maxCombo, remaining),
      maxCombo: state.maxCombo,
      remaining: remaining,
      score: state.score,
      kills: state.kills,
      shotsUsed: state.shotsUsed
    };
  }

  function validateState(state) {
    var errors = [];
    if (state.shotIndex < 0 || state.shotIndex > state.queue.length) errors.push('弹丸索引越界');
    if (state.score < 0) errors.push('负分数');
    state.zombies.forEach(function (z) {
      if (z.col < 0 || z.col >= COLS) errors.push('僵尸列越界 ' + z.id);
      if (z.row < 0 || z.row >= ROWS) errors.push('僵尸行越界 ' + z.id + ':' + z.row);
      if (z.color < 0 || z.color > 3) errors.push('颜色越界 ' + z.id);
      if (z.armor < 0 || z.ice < 0) errors.push('状态值为负 ' + z.id);
    });
    return errors;
  }

  return {
    COLS: COLS,
    ROWS: ROWS,
    LINE_ROW: LINE_ROW,
    PUSH_EVERY: PUSH_EVERY,
    COLOR_KEYS: COLOR_KEYS,
    COLOR_NAMES: COLOR_NAMES,
    SYMBOLS: SYMBOLS,
    COLOR_HEX: COLOR_HEX,
    LEVELS: LEVELS,
    createState: createState,
    cloneState: cloneState,
    advanceWave: advanceWave,
    totalAmmo: totalAmmo,
    totalZombies: totalZombies,
    fire: fire,
    revive: revive,
    result: result,
    starsFor: starsFor,
    remainingAmmo: remainingAmmo,
    currentShot: currentShot,
    previewShot: previewShot,
    sameColorGroup: sameColorGroup,
    lowestAtColumn: lowestAtColumn,
    aliveZombies: aliveZombies,
    at: at,
    byId: byId,
    isFrozen: isFrozen,
    validateState: validateState,
    shotFromString: shotFromString,
    colorIndex: colorIndex
  };
});
