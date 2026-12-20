/* ============================================================
   行业趋势路径页 · 区间轨迹模块（2026-12-20 上线）
   - 独立于上方主图：自选起止日期 + 多选行业
   - 画出区间内每个数据日的点：位置(x,y) / 大小(连续性) / 颜色(红蓝)
   - 相邻数据日用该日颜色的细线连接成轨迹；越新越深
   - 数据来源：window.SECTOR_DB（与主图同一份）
   ============================================================ */
(function () {
  "use strict";
  window.__SECTOR_TRACK = 1;

  var svg = document.getElementById("track-chart");
  var tooltip = document.getElementById("track-tooltip");
  if (!svg || !tooltip || !window.SECTOR_DB) return;

  var DB = window.SECTOR_DB;

  // ---------- 与上方主图完全一致的坐标范围 / 比例尺 ----------
  var VIEW = { w: 1000, h: 700, pad: { top: 50, right: 60, bottom: 60, left: 60 } };
  var COLOR = { blue: "#7B92B5", red: "#DC5F5F" };
  var REF_Y = 0.50, REF_X = 0.21;
  var R_MIN = 5, R_MAX = 19, R_POW = 1.6;

  function computeRanges(db) {
    var xMin = Infinity, xMax = -Infinity;
    var yMin = Infinity, yMax = -Infinity;
    var vMin = Infinity, vMax = -Infinity;
    var cMin = Infinity, cMax = -Infinity;
    Object.keys(db.dates).forEach(function (d) {
      (db.dates[d] || []).forEach(function (s) {
        if (!s) return;
        if (s.x < xMin) xMin = s.x;
        if (s.x > xMax) xMax = s.x;
        if (s.y < yMin) yMin = s.y;
        if (s.y > yMax) yMax = s.y;
        if (s.value < vMin) vMin = s.value;
        if (s.value > vMax) vMax = s.value;
        if (s.cont < cMin) cMin = s.cont;
        if (s.cont > cMax) cMax = s.cont;
      });
    });
    var xSpan = xMax - xMin, ySpan = yMax - yMin;
    var xPad = xSpan * 0.06, yPad = ySpan * 0.06;
    var cSpan = cMax - cMin || 0.1;
    var cPad = cSpan * 0.08;
    return {
      X: [xMin - xPad, xMax + xPad],
      Y: [yMin - yPad, yMax + yPad],
      V: [Math.floor((vMin - 0.5) * 2) / 2, Math.ceil((vMax + 0.5) * 2) / 2],
      C: [Math.round((cMin - cPad) * 100) / 100, Math.round((cMax + cPad) * 100) / 100],
      C_RAW: [cMin, cMax]
    };
  }

  function niceTicks(min, max, count) {
    var span = max - min;
    var step0 = span / Math.max(count, 1);
    var mag = Math.pow(10, Math.floor(Math.log10(step0)));
    var norm = step0 / mag;
    var step;
    if (norm < 1.5) step = 1;
    else if (norm < 3) step = 2;
    else if (norm < 7) step = 5;
    else step = 10;
    step *= mag;
    var start = Math.ceil(min / step) * step;
    var ticks = [];
    for (var v = start; v <= max + 1e-9; v += step) ticks.push(Math.round(v * 1000) / 1000);
    return ticks;
  }

  // 坐标范围固定 = 与上方主图完全一致（同一份 computeRanges 结果）
  var GLOBAL_RANGES = computeRanges(DB);
  var X_RANGE = GLOBAL_RANGES.X, Y_RANGE = GLOBAL_RANGES.Y, C_RAW = GLOBAL_RANGES.C_RAW;

  function xScale(x) {
    return VIEW.pad.left + (x - X_RANGE[0]) / (X_RANGE[1] - X_RANGE[0]) * (VIEW.w - VIEW.pad.left - VIEW.pad.right);
  }
  function yScale(y) {
    return VIEW.pad.top + (Y_RANGE[1] - y) / (Y_RANGE[1] - Y_RANGE[0]) * (VIEW.h - VIEW.pad.top - VIEW.pad.bottom);
  }
  function rScale(cont) {
    var cLo = C_RAW[0], cHi = C_RAW[1];
    var span = (cHi - cLo) || 0.1;
    var t = Math.min(1, Math.max(0, (cont - cLo) / span));
    return R_MIN + Math.pow(t, R_POW) * (R_MAX - R_MIN);
  }

  // ---------- 数据索引 ----------
  var ALL_DATES = Object.keys(DB.dates).sort();        // 升序
  var DATA = {};                                        // DATA[date][name] = sector
  ALL_DATES.forEach(function (d) {
    var m = {};
    (DB.dates[d] || []).forEach(function (s) { m[s.name] = s; });
    DATA[d] = m;
  });
  var INDUSTRIES = DB.industries || [];
  var DATA_DATE_SET = {};
  ALL_DATES.forEach(function (d) { DATA_DATE_SET[d] = true; });

  // ---------- 与主图一致的行业分组顺序（五色分行） ----------
  var FILTER_ORDER = [
    "银行","石油石化","有色金属","煤炭","钢铁","公用事业",
    "非银金融","电子","通信","计算机","传媒","电力设备","汽车","机械设备",
    "食品饮料","家用电器","轻工制造","美容护理","纺织服饰","商贸零售","社会服务",
    "房地产","建筑材料","建筑装饰",
    "医药生物","基础化工","交通运输","国防军工","农林牧渔","环保","综合"
  ];
  var FILTER_BANDS = [
    { color: "#2563eb", end: "公用事业" },
    { color: "#16a34a", end: "机械设备" },
    { color: "#dc2626", end: "社会服务" },
    { color: "#f59e0b", end: "建筑装饰" },
    { color: "#9ca3af", end: "综合" }
  ];
  var _bandEndIdx = FILTER_BANDS.map(function (b) { return FILTER_ORDER.indexOf(b.end); });
  function bandIndexOf(i) {
    for (var k = 0; k < FILTER_BANDS.length; k++) {
      if (i <= _bandEndIdx[k]) return k;
    }
    return FILTER_BANDS.length - 1;
  }

  // ---------- 模块状态 ----------
  var startDate = ALL_DATES[0];                         // 起始日期（默认最早）
  var endDate = ALL_DATES[ALL_DATES.length - 1];        // 结束日期（默认最新）
  var selected = {};                                    // 行业多选（默认先看一个，避免叠成一团）
  selected["银行"] = true;

  var days = [];                                        // 当前区间的数据日（升序）
  var dots = [];                                        // { el, sector, date, i, s, op }
  var segs = [];                                        // { el, i }  i=该段终点在 days 中的序号
  var sectorGroups = [];                                // { name, g }
  var playTimer = null;

  // ---------- DOM ----------
  var startBtn = document.getElementById("tp-start-btn");
  var endBtn = document.getElementById("tp-end-btn");
  var startLabel = document.getElementById("tp-start-label");
  var endLabel = document.getElementById("tp-end-label");
  var pop = document.getElementById("tp-pop");
  var listEl = document.getElementById("tp-list");
  var allBtn = document.getElementById("tp-all");
  var noneBtn = document.getElementById("tp-none");
  var countEl = document.getElementById("tp-count");
  var dotCountEl = document.getElementById("tp-dot-count");
  var rangebar = document.getElementById("tp-rangebar");
  var playBtn = document.getElementById("tp-play");

  function $(id) { return document.getElementById(id); }
  function el(name, attrs, parent) {
    var e = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (var k in attrs) {
      if (k === "text") e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    if (parent) parent.appendChild(e);
    return e;
  }
  function clearSvg() {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
  }

  // ---------- 坐标轴（同主图样式 + 同两条虚线：y=0.50 / x=0.21） ----------
  function renderAxes() {
    var XR = X_RANGE, YR = Y_RANGE;
    var innerW = VIEW.w - VIEW.pad.left - VIEW.pad.right;
    var innerH = VIEW.h - VIEW.pad.top - VIEW.pad.bottom;
    if (REF_Y >= YR[0] && REF_Y <= YR[1]) {
      el("line", { x1: VIEW.pad.left, y1: yScale(REF_Y), x2: VIEW.pad.left + innerW, y2: yScale(REF_Y), class: "axis-line" }, svg);
    }
    if (REF_X >= XR[0] && REF_X <= XR[1]) {
      el("line", { x1: xScale(REF_X), y1: VIEW.pad.top, x2: xScale(REF_X), y2: VIEW.pad.top + innerH, class: "axis-line" }, svg);
    }
    niceTicks(XR[0], XR[1], 5).forEach(function (v) {
      if (v < XR[0] || v > XR[1]) return;
      var x = xScale(v);
      el("line", { x1: x, y1: VIEW.pad.top + innerH, x2: x, y2: VIEW.pad.top + innerH + 5, class: "tick" }, svg);
      el("text", { x: x, y: VIEW.pad.top + innerH + 18, class: "axis-label", text: v.toFixed(2) }, svg);
    });
    niceTicks(YR[0], YR[1], 6).forEach(function (v) {
      if (v < YR[0] || v > YR[1]) return;
      var y = yScale(v);
      el("line", { x1: VIEW.pad.left - 5, y1: y, x2: VIEW.pad.left, y2: y, class: "tick" }, svg);
      el("text", { x: VIEW.pad.left - 10, y: y + 4, class: "axis-label", "text-anchor": "end", text: v.toFixed(2) }, svg);
    });
    el("text", { x: VIEW.pad.left + innerW / 2, y: VIEW.h - 12, class: "axis-title", "text-anchor": "middle", text: "波动性 →" }, svg);
    el("text", { x: 16, y: VIEW.pad.top + innerH / 2, class: "axis-title", "text-anchor": "middle", transform: "rotate(-90 16 " + (VIEW.pad.top + innerH / 2) + ")", text: "强弱水平 →" }, svg);
  }

  // ---------- 主渲染 ----------
  function render() {
    stopPlay(false);
    clearSvg();
    days = ALL_DATES.filter(function (d) { return d >= startDate && d <= endDate; });
    dots = [];
    segs = [];
    sectorGroups = [];

    var order = FILTER_ORDER.filter(function (n) { return selected[n]; });
    Object.keys(selected).forEach(function (n) { if (order.indexOf(n) < 0) order.push(n); });

    renderAxes();

    if (!days.length) {
      el("text", { x: VIEW.w / 2, y: VIEW.h / 2 - 30, class: "tp-empty", text: "所选区间没有数据日" }, svg);
    } else if (!order.length) {
      el("text", { x: VIEW.w / 2, y: VIEW.h / 2 - 30, class: "tp-empty", text: "请选择至少一个行业" }, svg);
    } else {
      var needLabels = order.length <= 8;
      var n = days.length;

      order.forEach(function (name) {
        var g = el("g", { class: "track-sector", "data-name": name }, svg);
        var pts = [];
        days.forEach(function (d, i) {
          var s = DATA[d] && DATA[d][name];
          if (!s) return;
          pts.push({ d: d, i: i, s: s, cx: xScale(s.x), cy: yScale(s.y), r: rScale(s.cont) });
        });
        if (!pts.length) { g.parentNode.removeChild(g); return; }

        // 轨迹线：逐段着色（取后一个点的颜色），越新越实
        for (var k = 1; k < pts.length; k++) {
          var a = pts[k - 1], b = pts[k];
          var t = n > 1 ? k / (n - 1) : 1;
          var seg = el("line", {
            x1: a.cx, y1: a.cy, x2: b.cx, y2: b.cy,
            class: "tp-seg",
            stroke: b.s.color === "blue" ? COLOR.blue : COLOR.red,
            "stroke-opacity": (0.16 + 0.44 * t).toFixed(2),
            "data-i": k
          }, g);
          segs.push({ el: seg, i: k });
        }

        // 点：位置 / 大小=连续性 / 颜色=当日红蓝；旧点淡、新点实
        pts.forEach(function (p) {
          var tt = n > 1 ? p.i / (n - 1) : 1;
          var op = 0.22 + 0.68 * tt;
          var c = el("circle", {
            cx: p.cx, cy: p.cy, r: p.r,
            fill: p.s.color === "blue" ? COLOR.blue : COLOR.red,
            "fill-opacity": op.toFixed(2),
            class: "tp-dot",
            "data-date": p.d,
            "data-i": p.i
          }, g);
          dots.push({ el: c, sector: name, date: p.d, i: p.i, s: p.s, op: op.toFixed(2) });
        });

        // 终点标签（选得少时才显示行业名，避免拥挤；靠右放不下则改放左侧）
        if (needLabels) {
          var last = pts[pts.length - 1];
          var lx = last.cx + last.r + 6, anchor = "start";
          if (lx + name.length * 12.8 > VIEW.w - VIEW.pad.right) {
            lx = last.cx - last.r - 6; anchor = "end";
          }
          el("text", { x: lx, y: last.cy + 4, class: "tp-end-label", "text-anchor": anchor, text: name }, g);
        }
        sectorGroups.push({ name: name, g: g });
      });
    }

    updateBar();
    updateCounts();
    hideTooltip();
  }

  // ---------- 顶部日期条 & 计数 ----------
  function updateBar() {
    if (!rangebar) return;
    var fmt = function (d) { return d.replace(/-/g, "."); };
    rangebar.innerHTML =
      '<span class="db-tag db-ref">起始</span>' + fmt(startDate) +
      '<span class="db-arrow">→</span>' +
      '<span class="db-tag db-base">结束</span>' + fmt(endDate) +
      '<span class="db-arrow">·</span>共 ' + days.length + ' 个数据日';
  }

  function updateCounts() {
    if (countEl) countEl.textContent = "已选 " + Object.keys(selected).length + " / " + INDUSTRIES.length;
    if (dotCountEl) {
      dotCountEl.textContent = days.length + " 个数据日 · " + Object.keys(selected).length + " 个行业 · " + dots.length + " 个点";
    }
  }

  // ---------- 按时间播放 ----------
  function revealUpTo(idx) {
    dots.forEach(function (d) {
      d.el.style.opacity = (d.i <= idx) ? d.op : "0";
    });
    segs.forEach(function (sg) {
      sg.el.style.opacity = (sg.i <= idx) ? "1" : "0";
    });
  }
  function resetReveal() {
    dots.forEach(function (d) { d.el.style.opacity = ""; });
    segs.forEach(function (sg) { sg.el.style.opacity = ""; });
  }
  function stopPlay(restore) {
    if (playTimer) { clearInterval(playTimer); playTimer = null; }
    if (restore) resetReveal();
    if (playBtn) playBtn.textContent = "▶ 按时间播放";
  }
  function startPlay() {
    if (playTimer) { stopPlay(true); return; }
    if (days.length < 2) return;
    hideTooltip();
    var n = days.length, idx = 0;
    revealUpTo(0);
    if (playBtn) playBtn.textContent = "⏹ 停止播放";
    var step = Math.max(110, Math.min(320, Math.round(14000 / n)));
    playTimer = setInterval(function () {
      idx++;
      revealUpTo(idx);
      if (idx >= n - 1) stopPlay(false);
    }, step);
  }
  if (playBtn) playBtn.addEventListener("click", startPlay);

  // ---------- tooltip / hover 高亮 ----------
  function hideTooltip() {
    tooltip.classList.remove("show");
    var act = svg.querySelectorAll(".tp-dot.active");
    for (var i = 0; i < act.length; i++) act[i].classList.remove("active");
    sectorGroups.forEach(function (s) { s.g.classList.remove("dim"); });
  }
  function moveTooltip(e) {
    var area = svg.parentElement;
    var rect = area.getBoundingClientRect();
    tooltip.style.left = (e.clientX - rect.left) + "px";
    tooltip.style.top = (e.clientY - rect.top) + "px";
  }
  function findDot(node) {
    var t = node;
    while (t && t !== svg) {
      if (t.classList && t.classList.contains("tp-dot")) return t;
      t = t.parentNode;
    }
    return null;
  }
  svg.addEventListener("mouseover", function (e) {
    var c = findDot(e.target);
    if (!c) { if (!playTimer) hideTooltip(); return; }
    var item = null;
    for (var i = 0; i < dots.length; i++) { if (dots[i].el === c) { item = dots[i]; break; } }
    if (!item) return;

    var act = svg.querySelectorAll(".tp-dot.active");
    for (var j = 0; j < act.length; j++) act[j].classList.remove("active");
    c.classList.add("active");
    sectorGroups.forEach(function (s) { s.g.classList.toggle("dim", s.name !== item.sector); });

    var s = item.s;
    tooltip.innerHTML =
      '<div class="tt-name">' + item.sector + ' · ' + item.date.replace(/-/g, ".") + '</div>' +
      '<div class="tt-row"><span>波动性</span><b>' + s.x.toFixed(3) + '</b></div>' +
      '<div class="tt-row"><span>强弱水平</span><b>' + s.y.toFixed(3) + '</b></div>' +
      '<div class="tt-row"><span>连续性</span><b>' + s.cont.toFixed(2) + '</b></div>' +
      '<div class="tt-row"><span>甜品度</span><b>' + s.value.toFixed(2) + '</b></div>' +
      '<div class="tt-row"><span>颜色</span><b>' + (s.color === "blue" ? "蓝" : "红") + '</b></div>' +
      '<div class="tt-row tt-sub">区间第 ' + (item.i + 1) + ' / ' + days.length + ' 个数据日</div>';
    tooltip.classList.add("show");
    moveTooltip(e);
  });
  svg.addEventListener("mousemove", function (e) {
    if (tooltip.classList.contains("show")) moveTooltip(e);
  });
  svg.addEventListener("mouseleave", function () {
    if (!playTimer) hideTooltip();
  });

  // ---------- 行业多选（与上方同款，五色分行） ----------
  function buildPicker() {
    if (!listEl) return;
    listEl.innerHTML = "";
    FILTER_BANDS.forEach(function (b, k) {
      var row = document.createElement("div");
      row.className = "sp-row";
      var items = document.createElement("div");
      items.className = "sp-row-items";
      FILTER_ORDER.forEach(function (name, i) {
        if (bandIndexOf(i) !== k) return;
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "sp-item" + (selected[name] ? " on" : "");
        btn.dataset.name = name;
        btn.innerHTML = '<span class="band-dot" style="background:' + b.color + '"></span>' + name;
        btn.addEventListener("click", function () {
          if (selected[name]) delete selected[name];
          else selected[name] = true;
          btn.classList.toggle("on", !!selected[name]);
          updateCounts();
          render();
        });
        items.appendChild(btn);
      });
      row.appendChild(items);
      listEl.appendChild(row);
    });
  }
  if (allBtn) allBtn.addEventListener("click", function () {
    selected = {};
    INDUSTRIES.forEach(function (n) { selected[n] = true; });
    buildPicker();
    render();
  });
  if (noneBtn) noneBtn.addEventListener("click", function () {
    selected = {};
    buildPicker();
    render();
  });

  // ---------- 双日期选择（同款日历） ----------
  var pickTarget = "start";
  var calView = { y: 2026, m: 8 };
  var viewMode = "days";
  var pad2 = function (n) { return (n < 10 ? "0" : "") + n; };

  function curDateForTarget() { return pickTarget === "start" ? startDate : endDate; }

  function buildCalendar(y, m, mode) {
    calView = { y: y, m: m };
    if (mode) viewMode = mode;
    if (viewMode === "days") buildDaysView(y, m);
    else if (viewMode === "months") buildMonthsView(y);
    else buildYearsView(y);
  }

  function buildDaysView(y, m) {
    var first = new Date(y, m - 1, 1);
    var startDow = (first.getDay() + 6) % 7;
    var daysInMonth = new Date(y, m, 0).getDate();
    var cur = curDateForTarget();
    var html =
      '<div class="dp-head">' +
      '<button type="button" class="dp-nav" data-nav="prev-m" aria-label="上个月">‹</button>' +
      '<button type="button" class="dp-title-btn" data-nav="pick-m" aria-label="选择月份">' + y + ' 年 ' + m + ' 月 ▾</button>' +
      '<button type="button" class="dp-nav" data-nav="next-m" aria-label="下个月">›</button>' +
      '</div>' +
      '<div class="dp-dow-row"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>' +
      '<div class="dp-grid">';
    for (var i = 0; i < startDow; i++) html += '<span class="dp-blank"></span>';
    for (var d = 1; d <= daysInMonth; d++) {
      var dateStr = y + "-" + pad2(m) + "-" + pad2(d);
      var hasData = !!DATA_DATE_SET[dateStr];
      var isSel = dateStr === cur;
      html += '<button type="button" class="dp-day' + (hasData ? " has-data" : "") + (isSel ? " selected" : "") + '" data-date="' + dateStr + '"' + (hasData ? "" : " disabled") + '>' + d + '</button>';
    }
    html += "</div>";
    pop.innerHTML = html;
  }

  function buildMonthsView(y) {
    var monthHasData = {};
    ALL_DATES.forEach(function (d) {
      var parts = d.split("-");
      if (parseInt(parts[0], 10) === y) monthHasData[parseInt(parts[1], 10)] = true;
    });
    var html =
      '<div class="dp-head">' +
      '<button type="button" class="dp-nav" data-nav="prev-y" aria-label="上一年">‹</button>' +
      '<button type="button" class="dp-title-btn" data-nav="pick-y" aria-label="选择年份">' + y + ' 年 ▾</button>' +
      '<button type="button" class="dp-nav" data-nav="next-y" aria-label="下一年">›</button>' +
      '</div><div class="dp-months">';
    for (var m = 1; m <= 12; m++) {
      var has = monthHasData[m];
      html += '<button type="button" class="dp-month' + (has ? " has-data" : "") + '" data-nav="pick-d" data-month="' + m + '"' + (has ? "" : " disabled") + '>' + m + '月' + (has ? ' <span class="dp-dot"></span>' : '') + '</button>';
    }
    html += "</div>";
    pop.innerHTML = html;
  }

  function buildYearsView(y) {
    var startY = y - 5, endY = y + 6;
    var html =
      '<div class="dp-head">' +
      '<button type="button" class="dp-nav" data-nav="prev-12y" aria-label="上 12 年">‹</button>' +
      '<button type="button" class="dp-title-btn" data-nav="back" aria-label="返回">' + startY + ' – ' + endY + '</button>' +
      '<button type="button" class="dp-nav" data-nav="next-12y" aria-label="下 12 年">›</button>' +
      '</div><div class="dp-years">';
    for (var yr = startY; yr <= endY; yr++) {
      var hasYear = ALL_DATES.some(function (d) { return d.indexOf(yr + "-") === 0; });
      html += '<button type="button" class="dp-year' + (hasYear ? " has-data" : "") + '" data-nav="pick-m" data-year="' + yr + '">' + yr + (hasYear ? ' <span class="dp-dot"></span>' : '') + '</button>';
    }
    html += "</div>";
    pop.innerHTML = html;
  }

  function openCalendar(target) {
    pickTarget = target;
    var wrap = $(target === "start" ? "tp-start-wrap" : "tp-end-wrap");
    if (wrap && pop.parentNode !== wrap) wrap.appendChild(pop);
    var parts = curDateForTarget().split("-");
    buildCalendar(parseInt(parts[0], 10), parseInt(parts[1], 10), "days");
    pop.hidden = false;
  }
  function closeCalendar() { pop.hidden = true; }

  function syncLabels() {
    if (startLabel) startLabel.textContent = startDate;
    if (endLabel) endLabel.textContent = endDate;
  }

  function setDate(date) {
    if (pickTarget === "start") {
      startDate = date;
      if (startDate > endDate) endDate = startDate;   // 起点晚于终点 → 终点跟到起点
    } else {
      endDate = date;
      if (endDate < startDate) startDate = endDate;   // 终点早于起点 → 起点退到终点
    }
    syncLabels();
    render();
  }

  if (startBtn && endBtn && pop) {
    startBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (pop.hidden || pickTarget !== "start") openCalendar("start");
      else closeCalendar();
    });
    endBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (pop.hidden || pickTarget !== "end") openCalendar("end");
      else closeCalendar();
    });

    pop.addEventListener("click", function (e) {
      e.stopPropagation();
      var month = e.target.closest("[data-nav='pick-d']");
      if (month) { buildCalendar(calView.y, parseInt(month.dataset.month, 10), "days"); return; }
      var year = e.target.closest(".dp-year");
      if (year) { buildCalendar(parseInt(year.dataset.year, 10), 1, "months"); return; }
      var titleBtn = e.target.closest(".dp-title-btn");
      if (titleBtn) {
        var nav = titleBtn.dataset.nav;
        if (nav === "pick-m") buildCalendar(calView.y, 1, "months");
        else if (nav === "pick-y") buildCalendar(calView.y, 1, "years");
        else if (nav === "back") buildCalendar(calView.y, 1, "months");
        return;
      }
      var navBtn = e.target.closest(".dp-nav");
      if (navBtn) {
        var nv = navBtn.dataset.nav;
        var y = calView.y, m = calView.m;
        if (nv === "prev-m") { m--; if (m < 1) { m = 12; y--; } buildCalendar(y, m, "days"); }
        else if (nv === "next-m") { m++; if (m > 12) { m = 1; y++; } buildCalendar(y, m, "days"); }
        else if (nv === "prev-y") { y--; buildCalendar(y, m, "months"); }
        else if (nv === "next-y") { y++; buildCalendar(y, m, "months"); }
        else if (nv === "prev-12y") { y -= 12; buildCalendar(y, m, "years"); }
        else if (nv === "next-12y") { y += 12; buildCalendar(y, m, "years"); }
        return;
      }
      var day = e.target.closest(".dp-day");
      if (day && day.dataset.date && !day.disabled) {
        setDate(day.dataset.date);
        closeCalendar();
      }
    });

    document.addEventListener("click", function (e) {
      if (!pop.hidden && !startBtn.contains(e.target) && !endBtn.contains(e.target) && !pop.contains(e.target)) {
        closeCalendar();
      }
    });
  }

  // ---------- 启动 ----------
  syncLabels();
  buildPicker();
  render();
})();
