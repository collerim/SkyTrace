(function () {
  "use strict";

  // Recorded identity for the single golden sample. Coordinates, times, and
  // point counts below are read from the fixture; these fields are the sample
  // notes that the GeoJSON does not encode as their own properties.
  var SAMPLE_RECORD = {
    flight: "MF8617",
    date: "2026-11-10",
    airlineZh: "厦门航空",
    originIata: "FOC",
    destinationIata: "CSX",
    originZh: "福州长乐",
    destinationZh: "长沙黄花",
    takeoffType: "found_mid_flight",
    landingType: "signal_lost",
    reconstruction: "FAIL"
  };

  var DEFAULT_CENTER = [27.2, 116.4];
  var DEFAULT_ZOOM = 5;

  var flightInput = document.getElementById("flight");
  var dateInput = document.getElementById("date");
  var form = document.getElementById("query-form");
  var summaryEl = document.getElementById("summary");
  var factsEl = document.getElementById("facts");
  var channelList = document.getElementById("channel-list");
  var mapEmpty = document.getElementById("map-empty");
  var legendEl = document.getElementById("legend");
  var mapCaption = document.getElementById("map-caption");
  var mapActions = document.getElementById("map-actions");
  var viewGapButton = document.getElementById("view-gap");
  var viewTrackButton = document.getElementById("view-track");
  var gapBounds = null;
  var trackBounds = null;

  var map = L.map("map", { scrollWheelZoom: false }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);

  var drawn = [];

  function clearDrawn() {
    drawn.forEach(function (layer) { map.removeLayer(layer); });
    drawn = [];
  }

  function addDrawn(layer) {
    layer.addTo(map);
    drawn.push(layer);
    return layer;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch];
    });
  }

  function normalizeFlight(value) {
    return String(value || "").trim().toUpperCase().replace(/\s+/g, "");
  }

  function haversineKm(lat1, lon1, lat2, lon2) {
    var R = 6371;
    var rad = Math.PI / 180;
    var dLat = (lat2 - lat1) * rad;
    var dLon = (lon2 - lon1) * rad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  function secondsOfDay(iso) {
    var date = new Date(iso);
    return date.getUTCHours() * 3600 + date.getUTCMinutes() * 60 + date.getUTCSeconds() + date.getUTCMilliseconds() / 1000;
  }

  function clock(iso, timeZoneLabel) {
    var date = new Date(iso);
    var shifted = timeZoneLabel === "CST" ? new Date(date.getTime() + 8 * 3600000) : date;
    var pad = function (n) { return String(n).padStart(2, "0"); };
    return pad(shifted.getUTCHours()) + ":" + pad(shifted.getUTCMinutes()) + ":" + pad(shifted.getUTCSeconds()) + (timeZoneLabel === "CST" ? " CST" : "Z");
  }

  function hm(iso) {
    return clock(iso, "CST").slice(0, 5);
  }

  function group(n, digits) {
    return new Intl.NumberFormat("zh-CN", {
      maximumFractionDigits: digits,
      minimumFractionDigits: digits
    }).format(n);
  }

  function featureById(collection, id) {
    return collection.features.find(function (feature) { return feature.id === id; });
  }

  function loadSample() {
    var fixture = window.SKYTRACE_FIXTURES;
    if (!fixture || !fixture.geojson || !fixture.rawPoints) {
      throw new Error("离线样本没有载入。");
    }
    var track = featureById(fixture.geojson, "mf8617-observed-track");
    var start = featureById(fixture.geojson, "observed-start");
    var end = featureById(fixture.geojson, "observed-end");
    var origin = featureById(fixture.geojson, "fuzhou-airport");
    var destination = featureById(fixture.geojson, "changsha-airport");
    if (!track || !start || !end || !origin || !destination || fixture.geojson.features.length !== 5) {
      throw new Error("样本要素数量与黄金样本不一致。");
    }
    var props = track.properties;
    var coords = track.geometry.coordinates;
    if (props.flight_number !== SAMPLE_RECORD.flight || props.flight_date !== SAMPLE_RECORD.date) {
      throw new Error("样本航班号或日期与记录不一致。");
    }
    if (coords.length !== 136 || props.engine_point_count !== 136) {
      throw new Error("轨迹点数不是 136。");
    }
    ["timestamps_utc", "altitudes_ft_baro", "ground_speeds_kt", "callsigns_at_points"].forEach(function (key) {
      if (!props[key] || props[key].length !== coords.length) {
        throw new Error("轨迹属性长度与坐标不一致。");
      }
    });
    if (fixture.rawPoints.length !== 233 || fixture.rawPoints.some(function (row) { return row.length !== 6; })) {
      throw new Error("原始点不是 233 条 6 字段记录。");
    }
    var startDate = new Date(props.observed_start_utc).toISOString().slice(0, 10);
    var endDate = new Date(props.observed_end_utc).toISOString().slice(0, 10);
    if (startDate !== SAMPLE_RECORD.date || endDate !== SAMPLE_RECORD.date) {
      throw new Error("观测窗口不在样本日期内。");
    }
    var startSec = secondsOfDay(props.observed_start_utc);
    var endSec = secondsOfDay(props.observed_end_utc);
    var before = [];
    var inWindow = [];
    var after = [];
    fixture.rawPoints.forEach(function (row) {
      if (row[1] < startSec - 0.001) before.push(row);
      else if (row[1] > endSec + 0.001) after.push(row);
      else inWindow.push(row);
    });
    inWindow.sort(function (a, b) { return a[1] - b[1]; });
    if (inWindow.length !== props.source_point_count) {
      throw new Error("窗口内原始点数与 source_point_count 不一致。");
    }
    var first = coords[0];
    var last = coords[coords.length - 1];
    var samePoint = function (coord, row) {
      return Math.abs(coord[0] - row[3]) < 1e-6 && Math.abs(coord[1] - row[2]) < 1e-6;
    };
    if (!samePoint(first, inWindow[0]) || !samePoint(last, inWindow[inWindow.length - 1])) {
      throw new Error("轨迹端点与原始点窗口不一致。");
    }
    if (!samePoint(first, { 3: start.geometry.coordinates[0], 2: start.geometry.coordinates[1] }) ||
        !samePoint(last, { 3: end.geometry.coordinates[0], 2: end.geometry.coordinates[1] })) {
      throw new Error("首末观测点与折线端点不一致。");
    }
    if (first[1] < 20 || first[1] > 40 || first[0] < 100 || first[0] > 130) {
      throw new Error("轨迹起点不在样本所在区域。");
    }
    var pathKm = 0;
    for (var i = 1; i < coords.length; i += 1) {
      pathKm += haversineKm(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
    }
    var observedSeconds = (new Date(props.observed_end_utc) - new Date(props.observed_start_utc)) / 1000;
    var blockSeconds = (new Date(props.reported_actual_arrival_local) - new Date(props.reported_actual_departure_local)) / 1000;
    var gapSeconds = (new Date(props.reported_actual_arrival_local) - new Date(props.observed_end_utc)) / 1000;
    var callsignHits = props.callsigns_at_points.filter(function (value) { return value === props.atc_callsign_broadcast; }).length;
    return {
      props: props,
      coords: coords,
      start: start,
      end: end,
      origin: origin,
      destination: destination,
      beforeCount: before.length,
      windowCount: inWindow.length,
      afterCount: after.length,
      pathKm: pathKm,
      observedSeconds: observedSeconds,
      blockSeconds: blockSeconds,
      gapSeconds: gapSeconds,
      callsignHits: callsignHits,
      originDistanceKm: haversineKm(origin.geometry.coordinates[1], origin.geometry.coordinates[0], first[1], first[0]),
      endToDestinationKm: haversineKm(last[1], last[0], destination.geometry.coordinates[1], destination.geometry.coordinates[0]),
      airportDistanceKm: haversineKm(origin.geometry.coordinates[1], origin.geometry.coordinates[0], destination.geometry.coordinates[1], destination.geometry.coordinates[0]),
      straightKm: haversineKm(first[1], first[0], last[1], last[0])
    };
  }

  var sampleError = null;
  var sample = null;
  try {
    sample = loadSample();
  } catch (error) {
    sampleError = error.message || "离线样本无法使用。";
  }

  function permanentChannels() {
    return [
      {
        id: "adsb-lol",
        name: "ADSB.lol",
        status: "无密钥",
        tone: "blocked",
        detail: "此通道以后要查询的话，需要单独的免费 API key。本页没有密钥，也不发起请求。"
      },
      {
        id: "opensky",
        name: "OpenSky",
        status: "未启用",
        tone: "blocked",
        detail: "历史访问此前不可用。本产品不启用 OpenSky，页面不向它发送请求。"
      },
      {
        id: "aeroapi",
        name: "FlightAware AeroAPI",
        status: "无历史数据",
        tone: "blocked",
        detail: "未启用。AeroAPI Personal 的免费额度不含历史航班，不能完成「航班号 + 日期 → 历史轨迹」。付费档不使用，页面也不发起请求。"
      }
    ];
  }

  function renderChannels(cards) {
    channelList.className = "channel-list";
    channelList.innerHTML = cards.map(function (card) {
      return (
        '<article class="channel" data-channel="' + escapeHtml(card.id) + '">' +
          '<div class="channel-top">' +
            '<h3>' + escapeHtml(card.name) + '</h3>' +
            '<p class="status status-' + escapeHtml(card.tone) + '">' + escapeHtml(card.status) + '</p>' +
          '</div>' +
          '<p class="channel-detail">' + escapeHtml(card.detail) + '</p>' +
        '</article>'
      );
    }).join("");
  }

  function offlineCard(mode) {
    if (sampleError) {
      return {
        id: "fixture",
        name: "离线样本",
        status: "无法读取",
        tone: "blocked",
        detail: sampleError + " 页面拒绝绘制，以免把不完整或错位的数据画成航迹。"
      };
    }
    if (mode === "hit") {
      return {
        id: "fixture",
        name: "离线样本",
        status: "已回放 · 不完整",
        tone: "partial",
        detail: "已载入内置 GeoJSON：136 点折线、首末观测点和计划机场 ZSFZ / ZGHA。这是重建结果的转录。观测约 " +
          group(sample.observedSeconds / 60, 1) + " 分钟，完整重建失败。"
      };
    }
    if (mode === "callsign") {
      return {
        id: "fixture",
        name: "离线样本",
        status: "无结果",
        tone: "empty",
        detail: "CXA8617 是样本里出现过的 ATC 呼号，不是本页的查询键。营销航班号 MF8617 不能普遍换成 ATC 呼号。请改查 MF8617 与 2026-11-10。此处不绘制轨迹。"
      };
    }
    if (mode === "miss") {
      return {
        id: "fixture",
        name: "离线样本",
        status: "无结果",
        tone: "empty",
        detail: "基础版只内置 MF8617 / 2026-11-10。这次查询没有对应样本，因此没有轨迹。"
      };
    }
    return {
      id: "fixture",
      name: "离线样本",
      status: "尚未查询",
      tone: "pending",
      detail: "查询后，只有 MF8617 / 2026-11-10 会回放，并标明轨迹不完整。"
    };
  }

  function airplanesCard(mode) {
    var policy = "页面不向 airplanes.live 发送请求。自动抓取不受该来源条款允许，因此只使用仓库里的这一份离线样本。";
    if (sampleError) {
      return { id: "airplanes", name: "airplanes.live", status: "无法读取", tone: "blocked", detail: policy };
    }
    if (mode === "hit") {
      return {
        id: "airplanes",
        name: "airplanes.live",
        status: "仅离线样本",
        tone: "partial",
        detail: "对照仓库里的 6 字段原始点，不联网。文件共 " +
          (sample.beforeCount + sample.windowCount + sample.afterCount) +
          " 点：观测窗口内 " + sample.windowCount + " 点，窗口之前 " + sample.beforeCount +
          " 点（时间更早、位置不同，不画进这次航迹）" +
          (sample.afterCount ? "，窗口之后 " + sample.afterCount + " 点也不绘制" : "") +
          "。字段依次为序号、UTC 当日秒、纬度、经度、气压高度（英尺）、地速（节）。" + policy
      };
    }
    if (mode === "miss" || mode === "callsign") {
      return {
        id: "airplanes",
        name: "airplanes.live",
        status: "无结果",
        tone: "empty",
        detail: "没有这次查询的离线样本。" + policy
      };
    }
    return {
      id: "airplanes",
      name: "airplanes.live",
      status: "尚未查询",
      tone: "pending",
      detail: policy
    };
  }

  function renderChannelState(mode) {
    renderChannels([offlineCard(mode), airplanesCard(mode)].concat(permanentChannels()));
  }

  function resetMap(emptyText) {
    clearDrawn();
    map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    mapEmpty.hidden = false;
    mapEmpty.textContent = emptyText;
    legendEl.hidden = true;
    legendEl.innerHTML = "";
    mapActions.hidden = true;
    gapBounds = null;
    trackBounds = null;
    setViewPressed(null);
    mapCaption.textContent = "底图为 OpenStreetMap。当前没有可绘制的航迹。";
  }

  function setViewPressed(which) {
    viewGapButton.setAttribute("aria-pressed", which === "gap" ? "true" : "false");
    viewTrackButton.setAttribute("aria-pressed", which === "track" ? "true" : "false");
  }

  function showGap() {
    if (!gapBounds) return;
    map.fitBounds(gapBounds, { padding: [28, 28] });
    setViewPressed("gap");
  }

  function showTrack() {
    if (!trackBounds) return;
    map.fitBounds(trackBounds, { padding: [40, 40] });
    setViewPressed("track");
  }

  function showFacts(model) {
    var props = model.props;
    var observedShare = model.blockSeconds > 0 ? (model.observedSeconds / model.blockSeconds) * 100 : 0;
    var rows = function (pairs) {
      return "<dl>" + pairs.map(function (pair) {
        return "<dt>" + escapeHtml(pair[0]) + "</dt><dd>" + escapeHtml(pair[1]) + "</dd>";
      }).join("") + "</dl>";
    };
    factsEl.hidden = false;
    factsEl.innerHTML =
      '<div class="fact-groups">' +
        '<section><h3>航班</h3>' + rows([
          ["航空公司", SAMPLE_RECORD.airlineZh + "（" + props.operating_carrier + "）"],
          ["航班号", props.flight_number],
          ["日期", props.flight_date],
          ["机型", props.aircraft_type],
          ["注册号", props.aircraft_registration],
          ["ICAO24", props.icao24],
          ["ATC 呼号", props.atc_callsign_broadcast + "，" + model.coords.length + " 个点里有 " + model.callsignHits + " 个"],
          ["计划航路", SAMPLE_RECORD.originIata + " / " + model.origin.properties.ident + " " + SAMPLE_RECORD.originZh + " → " + SAMPLE_RECORD.destinationIata + " / " + model.destination.properties.ident + " " + SAMPLE_RECORD.destinationZh]
        ]) + "</section>" +
        '<section><h3>覆盖</h3>' + rows([
          ["报告起降", hm(props.reported_actual_departure_local) + "–" + hm(props.reported_actual_arrival_local) + " CST（" + clock(props.reported_actual_departure_local, "UTC").slice(0, 5) + "Z–" + clock(props.reported_actual_arrival_local, "UTC").slice(0, 5) + "Z）"],
          ["观测窗口", clock(props.observed_start_utc, "CST") + " – " + clock(props.observed_end_utc, "CST")],
          ["对应 UTC", clock(props.observed_start_utc, "UTC") + " – " + clock(props.observed_end_utc, "UTC")],
          ["观测时长", "约 " + group(model.observedSeconds / 60, 1) + " 分钟（" + group(model.observedSeconds, 1) + " 秒）"],
          ["距报告到达", "末点早约 " + group(model.gapSeconds / 60, 1) + " 分钟"],
          ["起飞类型", SAMPLE_RECORD.takeoffType + "（首点高度 " + group(props.altitudes_ft_baro[0], 0) + " ft）"],
          ["落地类型", SAMPLE_RECORD.landingType + "（末点高度 " + group(props.altitudes_ft_baro[props.altitudes_ft_baro.length - 1], 0) + " ft，地速 " + group(props.ground_speeds_kt[props.ground_speeds_kt.length - 1], 1) + " kt）"],
          ["完整重建", "失败"],
          ["点数", "原始文件 " + (model.beforeCount + model.windowCount + model.afterCount) + "；窗口内 " + model.windowCount + "；去重后 " + model.coords.length],
          ["距离", "折线约 " + group(model.pathKm, 1) + " km；首点距 " + model.origin.properties.ident + " 约 " + group(model.originDistanceKm, 1) + " km；末点距 " + model.destination.properties.ident + " 约 " + group(model.endToDestinationKm, 0) + " km；两机场约 " + group(model.airportDistanceKm, 0) + " km"]
        ]) + "</section>" +
      "</div>" +
      '<div class="coverage">' +
        '<div class="coverage-label"><span>报告航段中有观测的时间</span><span>约 ' + group(model.observedSeconds / 60, 1) + " / " + group(model.blockSeconds / 60, 0) + ' 分钟</span></div>' +
        '<div class="bar" role="img" aria-label="报告航段约 ' + group(model.blockSeconds / 60, 0) + " 分钟，其中约 " + group(model.observedSeconds / 60, 1) + ' 分钟有观测"><span class="bar-observed" style="width:' + observedShare.toFixed(2) + '%"></span></div>' +
        '<p class="coverage-note">橙色是有观测的时间，斜线是报告航段里没有轨迹的时间。条带表示时间覆盖，不是航路完成比例。</p>' +
      "</div>";
  }

  function drawSample(model) {
    clearDrawn();
    var latlngs = model.coords.map(function (coord) { return [coord[1], coord[0]]; });
    addDrawn(L.polyline(latlngs, {
      color: "#ffffff",
      weight: 8,
      opacity: 0.95,
      smoothFactor: 0,
      interactive: false
    }));
    var line = addDrawn(L.polyline(latlngs, {
      color: "#d35400",
      weight: 4,
      opacity: 1,
      smoothFactor: 0
    }));
    line.bindPopup("已观测的不完整轨迹，共 " + model.coords.length + " 个点。观测约 " +
      group(model.observedSeconds / 60, 1) + " 分钟，完整重建失败。");

    var startLl = [model.start.geometry.coordinates[1], model.start.geometry.coordinates[0]];
    var endLl = [model.end.geometry.coordinates[1], model.end.geometry.coordinates[0]];
    addDrawn(L.circleMarker(startLl, {
      radius: 6,
      color: "#8a3412",
      weight: 2,
      fillColor: "#e07a3d",
      fillOpacity: 1
    })).bindPopup("首个观测点 " + clock(model.start.properties.time_utc, "UTC") + "，高度 " +
      group(model.start.properties.altitude_ft, 0) + " ft。起飞类型 " + SAMPLE_RECORD.takeoffType + "。");
    addDrawn(L.circleMarker(endLl, {
      radius: 7,
      color: "#8a3412",
      weight: 2,
      fillColor: "#ffffff",
      fillOpacity: 1
    })).bindPopup("最后观测点 " + clock(model.end.properties.time_utc, "UTC") + "，高度 " +
      group(model.end.properties.altitude_ft, 0) + " ft。落地类型 " + SAMPLE_RECORD.landingType + "，这里不是到达机场。");

    addAirport(model.origin, false);
    addAirport(model.destination, true);

    trackBounds = L.latLngBounds(latlngs);
    gapBounds = L.latLngBounds(latlngs);
    gapBounds.extend([model.origin.geometry.coordinates[1], model.origin.geometry.coordinates[0]]);
    gapBounds.extend([model.destination.geometry.coordinates[1], model.destination.geometry.coordinates[0]]);
    mapActions.hidden = false;
    showGap();
    map.invalidateSize();

    mapEmpty.hidden = true;
    legendEl.hidden = false;
    legendEl.innerHTML =
      '<li><span class="swatch"></span>已观测的不完整轨迹</li>' +
      '<li><span class="swatch swatch-airport"></span>ZSFZ 计划起飞</li>' +
      '<li><span class="swatch swatch-missing"></span>ZGHA 计划到达，未观测</li>';
    mapCaption.textContent = "图幅包含计划起降机场，便于看出观测段仍在福州附近。橙色线只连接样本中的观测点。";
  }

  function addAirport(feature, unobserved) {
    var ident = feature.properties.ident;
    var marker = addDrawn(L.marker([feature.geometry.coordinates[1], feature.geometry.coordinates[0]], {
      icon: L.divIcon({
        className: "ap-icon",
        html: '<span class="ap-code' + (unobserved ? " ap-code-unobserved" : "") + '">' + escapeHtml(ident) + "</span>",
        iconSize: [54, 22],
        iconAnchor: [27, 11]
      })
    }));
    var role = unobserved
      ? "计划到达机场。样本中没有这个 ADS-B 点，也没有落地。"
      : "计划起飞机场。这个标记不是 ADS-B 轨迹点。";
    marker.bindPopup(escapeHtml(ident) + " " + escapeHtml(feature.properties.name) + "。" + role);
  }

  function renderWaiting() {
    summaryEl.innerHTML =
      '<div class="banner">' +
        '<p class="banner-kicker">尚未查询</p>' +
        '<h2>输入航班号和日期</h2>' +
        '<p>内置样本会画出一段轨迹，并写明它不完整。其他航班号或日期不会生成轨迹。</p>' +
      "</div>";
    factsEl.hidden = true;
    factsEl.innerHTML = "";
    renderChannelState(sampleError ? "error" : "pending");
    resetMap("没有轨迹");
  }

  function renderMiss(flight, date, mode) {
    var title = mode === "callsign" ? "呼号不能代替这次查询" : "这次查询没有可绘制的航迹";
    var body = mode === "callsign"
      ? "ATC 呼号 CXA8617 出现在 MF8617 样本的部分点上。本页按营销航班号查询，不把呼号自动换成航班号，也不为此绘制轨迹。"
      : "查询的是 " + flight + " / " + date + "。基础版只有 MF8617 / 2026-11-10 的离线样本，其他查询保持空白。";
    summaryEl.innerHTML =
      '<div class="banner">' +
        '<p class="banner-kicker">无轨迹</p>' +
        "<h2>" + escapeHtml(title) + "</h2>" +
        "<p>" + escapeHtml(body) + "</p>" +
      "</div>";
    factsEl.hidden = true;
    factsEl.innerHTML = "";
    renderChannelState(mode);
    resetMap("没有轨迹");
  }

  function renderHit() {
    var minutes = group(sample.observedSeconds / 60, 1);
    summaryEl.innerHTML =
      '<div class="banner banner-partial">' +
        '<p class="banner-kicker">轨迹不完整</p>' +
        "<h2>观测约 " + minutes + " 分钟，缺失 FOC 到 CSX 的绝大部分</h2>" +
        "<p>样本覆盖 " + escapeHtml(clock(sample.props.observed_start_utc, "UTC")) + " 至 " +
        escapeHtml(clock(sample.props.observed_end_utc, "UTC")) +
        "。报告到达为 15:21 CST（07:21Z），末点早于到达约 " + group(sample.gapSeconds / 60, 0) +
        " 分钟。完整重建：失败。起飞类型 <code>" + SAMPLE_RECORD.takeoffType +
        "</code>，落地类型 <code>" + SAMPLE_RECORD.landingType + "</code>。</p>" +
      "</div>";
    showFacts(sample);
    renderChannelState("hit");
    drawSample(sample);
  }

  function renderSampleError() {
    summaryEl.innerHTML =
      '<div class="banner banner-partial">' +
        '<p class="banner-kicker">样本未通过检查</p>' +
        "<h2>已拒绝绘制轨迹</h2>" +
        "<p>" + escapeHtml(sampleError) + "</p>" +
      "</div>";
    factsEl.hidden = true;
    factsEl.innerHTML = "";
    renderChannelState("error");
    resetMap("没有轨迹");
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (sampleError) {
      renderSampleError();
      return;
    }
    var flight = normalizeFlight(flightInput.value);
    var date = dateInput.value;
    if (!flight || !date) {
      summaryEl.innerHTML =
        '<div class="banner">' +
          '<p class="banner-kicker">无法查询</p>' +
          "<h2>请同时填写航班号和日期</h2>" +
          "<p>两个字段都需要。空白查询不会生成轨迹。</p>" +
        "</div>";
      factsEl.hidden = true;
      factsEl.innerHTML = "";
      renderChannelState("pending");
      resetMap("没有轨迹");
      return;
    }
    if (flight === SAMPLE_RECORD.flight && date === SAMPLE_RECORD.date) {
      renderHit();
      return;
    }
    if (flight === sample.props.atc_callsign_broadcast && date === SAMPLE_RECORD.date) {
      renderMiss(flight, date, "callsign");
      return;
    }
    renderMiss(flight, date, "miss");
  });

  document.getElementById("fill-sample").addEventListener("click", function () {
    flightInput.value = SAMPLE_RECORD.flight;
    dateInput.value = SAMPLE_RECORD.date;
    flightInput.focus();
  });

  flightInput.addEventListener("input", function () {
    var start = flightInput.selectionStart;
    var end = flightInput.selectionEnd;
    var upper = flightInput.value.toUpperCase();
    if (upper !== flightInput.value) {
      flightInput.value = upper;
      flightInput.setSelectionRange(start, end);
    }
  });

  viewGapButton.addEventListener("click", showGap);
  viewTrackButton.addEventListener("click", showTrack);

  if (sampleError) renderSampleError();
  else renderWaiting();

  window.addEventListener("load", function () { map.invalidateSize(); });
})();
