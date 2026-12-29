// The buyer page and the seller's cover sheets run the same scoring and chart code.
function createReport(config) {
  "use strict";
  const svgNamespace = "http://www.w3.org/2000/svg";
  const usesRadar = config.mode === "quiz" &&
    (config.chart ? config.chart === "radar" : config.theme === "dark-radar");

  function calculateScores(answers) {
    return Object.fromEntries(config.dimensions.map(({ id }) => {
      let lower = 0;
      let upper = 0;
      let actual = 0;
      for (const [index, question] of config.questions.entries()) {
        const values = question.choices.map(choice => choice.scores[id] ?? 0);
        lower += Math.min(...values);
        upper += Math.max(...values);
        actual += values[answers[index]];
      }
      return [id, Math.round(100 * (actual - lower) / (upper - lower))];
    }));
  }

  function rankedResults(scores) {
    return config.results
      .map((result, index) => ({
        result, index,
        distance: config.dimensions.reduce((sum, { id }) => sum + (scores[id] - result.profile[id]) ** 2, 0),
      }))
      .sort((a, b) => a.distance - b.distance || a.index - b.index)
      .map(item => item.result);
  }

  function exampleChoices() {
    return config.questions.map(({ choices }, i) =>
      config.exampleAnswers ? config.exampleAnswers.charCodeAt(i) - 65 : i % choices.length);
  }

  function evaluate(answers = exampleChoices()) {
    const scores = calculateScores(answers);
    const [result, nextResult] = rankedResults(scores);
    return { scores, result, nextResult };
  }

  function svg(tag, attributes = {}) {
    const element = document.createElementNS(svgNamespace, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  }

  function radar(scores) {
    const chart = svg("svg", { viewBox: "0 0 380 250", class: "radar" });
    chart.setAttribute("role", "img");
    chart.setAttribute("aria-label", "各维度分布雷达图，下方提供文字分数");

    const angle = i => -Math.PI / 2 + i * 2 * Math.PI / config.dimensions.length;
    const point = (i, radius) => [
      190 + Math.cos(angle(i)) * radius,
      125 + Math.sin(angle(i)) * radius,
    ];
    const polygon = radii => radii.map((radius, i) => point(i, radius).join(",")).join(" ");
    for (const level of [30, 57, 84]) {
      chart.append(svg("polygon", {
        points: polygon(config.dimensions.map(() => level)),
        fill: "none", stroke: "currentColor", "stroke-opacity": ".28",
      }));
    }
    config.dimensions.forEach((dimension, index) => {
      const [x, y] = point(index, 84);
      chart.append(svg("line", {
        x1: 190, y1: 125, x2: x, y2: y, stroke: "currentColor", "stroke-opacity": ".29",
      }));
      const [lx, ly] = point(index, 104);
      const label = svg("text", {
        x: lx, y: ly, "text-anchor": "middle", "dominant-baseline": "middle",
        fill: "currentColor", "font-size": "12",
      });
      label.textContent = dimension.label;
      chart.append(label);
    });
    chart.append(svg("polygon", {
      points: polygon(config.dimensions.map(dimension => scores[dimension.id] * .84)),
      fill: "currentColor", "fill-opacity": ".26", stroke: "currentColor", "stroke-width": "2",
    }));
    return chart;
  }

  return { evaluate, radar, usesRadar };
}

(() => {
  "use strict";

  const config = JSON.parse(document.getElementById("studio-data").textContent);
  const app = document.getElementById("app");
  const coverArtwork = document.getElementById("cover-artwork");
  const photoMode = config.mode === "photo";
  const questionCount = config.questions.length;
  const storageKey = "xhs-test-studio:" + config.id + ":" + config.revision;
  const report = createReport(config);
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(storageKey)) || {};
  } catch {
    // Local-file and private browser storage may be unavailable.
  }
  const answers = config.questions.map((question, index) => {
    const value = Array.isArray(saved.answers) ? saved.answers[index] : null;
    return Number.isInteger(value) && value >= 0 && value < question.choices.length ? value : null;
  });
  let streak = answers.indexOf(null);
  if (streak < 0) streak = questionCount;
  let position = streak;
  let unlocked = saved.unlocked === true;
  let photo = null;
  let posterURL = null;

  function remember() {
    const canKeepAnswers = !photoMode || answers.every(answer => answer !== null);
    try {
      localStorage.setItem(storageKey, JSON.stringify({
        unlocked,
        answers: canKeepAnswers ? answers : [],
      }));
    } catch {
      // The current session still works when storage is disabled.
    }
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function button(label, className, action) {
    const control = node("button", className, label);
    control.type = "button";
    control.addEventListener("click", action);
    return control;
  }

  function mount(view, screen, focus = true) {
    if (posterURL) URL.revokeObjectURL(posterURL);
    posterURL = null;
    app.dataset.view = view;
    app.replaceChildren(screen);
    if (!focus) return;
    window.scrollTo(0, 0);
    const heading = screen.querySelector("h1");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }

  function palette(colors, name) {
    const swatches = node("div", "palette");
    swatches.setAttribute("role", "img");
    swatches.setAttribute("aria-label", name + " " + colors.join("、"));
    for (const color of colors) {
      const block = node("span");
      block.style.setProperty("--swatch", color);
      swatches.append(block);
    }
    return swatches;
  }

  function startScreen(showFocus = true) {
    const view = node("section", "screen opening");
    const hero = node("div", "hero");
    if (coverArtwork || photoMode) {
      const art = node("div", "hero-art");
      if (coverArtwork) {
        coverArtwork.hidden = false;
        art.append(coverArtwork);
      } else {
        art.append(palette(config.results[0].palette, "色卡示例"));
      }
      hero.append(art);
    }
    const heading = node("div", "hero-heading");
    heading.append(
      node("h1", "hero-title", config.title),
      node("p", "lead", config.subtitle),
      node("p", "meta", questionCount + (photoMode ? " 组色布对比" : " 道题") + " · " + config.results.length + " 种结果"),
    );
    hero.append(heading);
    view.append(hero);

    const form = node("form", "access");
    form.noValidate = true;
    const field = node("div", "field");
    const label = node("label", "", config.preview ? "输入体验码" : "输入通用授权码");
    label.htmlFor = "access-code";
    const input = node("input");
    input.id = "access-code";
    input.type = "text";
    input.name = "access-code";
    input.autocomplete = "off";
    input.autocapitalize = "characters";
    input.spellcheck = false;
    input.maxLength = 40;
    input.placeholder = config.preview ? "体验码：STUDIO-DEMO" : "在订单发货信息中查看";
    const error = node("p", "error");
    error.id = "access-error";
    error.setAttribute("role", "status");
    input.setAttribute("aria-describedby", error.id);
    field.append(label, input, error);
    const submit = node("button", "primary", "解锁测试");
    submit.type = "submit";
    form.append(field, submit);
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (input.value.trim().toUpperCase() !== config.accessCode) {
        input.setAttribute("aria-invalid", "true");
        error.textContent = config.preview ? "体验码不匹配，请输入 STUDIO-DEMO。" : "口令不匹配，请核对订单中的通用码。";
        input.focus();
        return;
      }
      unlocked = true;
      remember();
      continueTest();
    });
    if (config.preview) {
      hero.append(node("p", "meta", "本页面为体验版，尚未接入收款。体验码：STUDIO-DEMO"));
    }
    hero.append(node("p", "meta", "答题进度保存在本机浏览器，共用设备请注意。"));
    hero.append(form);
    mount("locked", view, showFocus);
  }

  function continueTest(showFocus = true) {
    if (!unlocked) return startScreen(showFocus);
    if (position >= questionCount) return resultScreen(false, showFocus);
    if (photoMode && !photo) return photoScreen(showFocus);
    return questionScreen(showFocus);
  }

  async function loadPortrait(file) {
    if (!file) throw new Error("请先选择一张照片。");
    if (!/\.(jpe?g|png|webp)$/i.test(file.name) && !/^image\/(jpeg|png|webp)$/.test(file.type)) {
      throw new Error("请选择 JPEG、PNG 或 WebP 照片。");
    }
    if (file.size > 16 * 1024 * 1024) throw new Error("照片超过 16 MB，请换一张较小的照片。");
    const url = URL.createObjectURL(file);
    try {
      const source = new Image();
      await new Promise((resolve, reject) => {
        source.onload = resolve;
        source.onerror = () => reject(new Error("浏览器无法读取这张照片，请换一张。"));
        source.src = url;
      });
      const canvas = node("canvas");
      const ratio = Math.min(1, 900 / Math.max(source.naturalWidth, source.naturalHeight));
      canvas.width = Math.max(1, Math.round(source.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(source.naturalHeight * ratio));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("当前浏览器无法处理照片，请用系统浏览器打开。");
      context.fillStyle = "#e6dfd8";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", .88);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function photoScreen(showFocus) {
    const view = node("section", "screen");
    const card = node("div", "card");
    const input = node("input", "photo-input");
    input.type = "file";
    input.id = "portrait";
    input.accept = "image/jpeg,image/png,image/webp";
    const label = node("label", "", "从相册选择照片");
    label.htmlFor = input.id;
    const message = node("p", "error");
    message.setAttribute("aria-live", "polite");
    const thumbnail = node("img", "portrait-preview");
    thumbnail.alt = "选择的自拍预览";
    thumbnail.hidden = true;
    const next = button("开始色布对比", "primary", () => questionScreen());
    next.disabled = true;
    let selection = 0;
    input.addEventListener("change", async () => {
      const current = ++selection;
      next.disabled = true;
      thumbnail.hidden = true;
      thumbnail.removeAttribute("src");
      message.textContent = "";
      photo = null;
      if (!input.files.length) return;
      try {
        const portrait = await loadPortrait(input.files[0]);
        if (current !== selection) return;
        photo = portrait;
        thumbnail.src = photo;
        thumbnail.hidden = false;
        next.disabled = false;
      } catch (error) {
        if (current === selection) message.textContent = error.message;
      }
    });
    card.append(label, input, message, thumbnail, next);
    view.append(
      node("h1", "question", "选一张自然光下的正脸照"),
      node("p", "lead", "关闭滤镜和美颜。照片只用于当前页面的色布对比。"),
      card,
    );
    if (config.preview) view.append(button("预览演示结果", "secondary", () => resultScreen(true)));
    mount("photo", view, showFocus);
  }

  function questionScreen(showFocus = true) {
    const question = config.questions[position];
    const view = node("section", "screen");
    const row = node("div", "progress-row");
    const back = button("← 上一题", "secondary", () => {
      position -= 1;
      questionScreen();
    });
    back.disabled = position === 0;
    const number = node("span", "counter", "第 " + (position + 1) + " / " + questionCount + (photoMode ? " 组" : " 题"));
    row.append(back, number);
    const progress = node("progress");
    progress.max = questionCount;
    progress.value = position + 1;
    progress.setAttribute("aria-label", "当前测试进度");
    const options = node("div", photoMode ? "choices photo-layout" : "choices");
    question.choices.forEach((choice, index) => {
      const option = button("", photoMode ? "choice photo-choice" : "choice", () => {
        answers[position] = index;
        position += 1;
        remember();
        continueTest();
      });
      option.setAttribute("aria-pressed", String(answers[position] === index));
      if (photoMode) {
        const drape = node("div", "drape");
        drape.style.setProperty("--swatch", choice.color);
        const image = node("img");
        image.src = photo;
        image.alt = "";
        drape.append(image);
        option.append(drape, node("span", "", choice.label));
      } else {
        const letter = node("span", "option-index", String.fromCharCode(65 + index));
        letter.setAttribute("aria-hidden", "true");
        option.append(letter, node("span", "", choice.label));
      }
      options.append(option);
    });
    const heading = node("div", "question-heading");
    heading.append(node("h1", "question", question.prompt));
    view.append(row, progress, heading, options);
    if (config.preview) view.append(button("预览演示结果", "secondary demo-action", () => resultScreen(true)));
    mount("question", view, showFocus);
  }

  function scoreBars(scores) {
    const list = node("div", "axis-list");
    for (const { id, label, low, high } of config.dimensions) {
      const axis = node("div", "axis");
      const title = node("div", "axis-row");
      title.append(node("strong", "", label), node("span", "", scores[id] + " / 100"));
      const track = node("div", "axis-track");
      track.setAttribute("aria-hidden", "true");
      track.style.setProperty("--score", scores[id] + "%");
      const ends = node("div", "axis-row");
      ends.append(node("span", "", low), node("span", "", high));
      axis.append(title, track, ends);
      list.append(axis);
    }
    return list;
  }

  function highestDimensions(scores) {
    const highest = Math.max(...config.dimensions.map(({ id }) => scores[id]));
    const labels = config.dimensions.filter(({ id }) => scores[id] === highest).map(({ label }) => label);
    return { highest, labels };
  }

  function highestDescription(scores) {
    const { highest, labels } = highestDimensions(scores);
    return (labels.length > 1 ? "本次并列最高：" : "本次得分最高：") + labels.join("、") + "（" + highest + " 分）";
  }

  function resultScreen(preview, showFocus = true) {
    const { scores, result: matchedResult, nextResult } = report.evaluate(preview ? undefined : answers);
    const tied = !photoMode && highestDimensions(scores).labels.length > 1;
    const allZero = tied && highestDimensions(scores).highest === 0;
    const result = tied ? {
      ...matchedResult,
      title: allZero ? "尚无突出偏好" : "多项偏好并重",
      descriptor: allZero ? "本次各维度得分均为 0" : "本次有多个维度得分相同",
      quote: "可以从最想改善的一项开始",
      summary: allZero ? "本次各维度得分都为 0，暂不能区分你更看重哪一项。可以结合实际情况重新思考。" : "这些维度本次得分相同，结果不区分先后。偏好可能随阶段变化，可以结合实际情况重新排序。",
      tips: [
        { title: "逐项观察", text: "看看这些方面分别有哪些具体需求，区分底线与希望改善的部分。" },
        { title: "尝试一个调整", text: "先挑一项最想改善的事情，确定一个能采取的小行动。" },
      ],
    } : matchedResult;
    const view = node("section", "screen");
    const intro = node("div", "report-intro");
    intro.append(
      node("p", "kicker", preview ? "演示报告 · 示例答案" : photoMode ? "你的主季型" : "你的匹配结果"),
      node("h1", "report-title", result.title),
      node("p", "kicker", result.descriptor),
      node("p", "quote", "「" + result.quote + "」"),
      node("p", "lead", result.summary),
    );
    if (!photoMode) intro.append(node("p", "meta", highestDescription(scores)));
    view.append(intro);
    if (photoMode) {
      const colors = node("section", "card");
      colors.append(
        node("h2", "section-title", "推荐色"), palette(result.palette, "推荐色"),
        node("h2", "section-title", "慎用色"), palette(result.avoid, "慎用色"),
        node("p", "lead", "第二适合型 · " + nextResult.title),
      );
      view.append(colors);
    }
    const chart = node("section", "card report-chart");
    chart.append(node("h2", "", photoMode ? "三轴对比结果" : "维度分布"));
    if (report.usesRadar) chart.append(report.radar(scores));
    chart.append(scoreBars(scores));
    view.append(chart);

    const advice = node("section", "card");
    advice.append(node("h2", "section-title", "可以试试"));
    for (const tip of result.tips) {
      const item = node("div", "tip");
      item.append(node("h3", "", tip.title), node("p", "", tip.text));
      advice.append(item);
    }
    view.append(advice);

    const actions = node("div", "controls");
    const poster = node("section", "card");
    poster.hidden = true;
    const posterButton = button("生成可保存的海报", "primary", () => makePoster(result, scores, posterButton, poster, preview));
    posterButton.id = "make-poster";
    const reset = preview
      ? button("返回答题", "secondary", () => continueTest())
      : button("重新测试", "secondary", () => {
        answers.fill(null);
        position = 0;
        photo = null;
        remember();
        continueTest();
      });
    actions.append(posterButton, poster, reset);
    view.append(actions);
    mount("result", view, showFocus);
  }

  function wrapText(context, value, maxWidth) {
    const lines = [];
    let current = "";
    const tokens = value.match(/[A-Za-z0-9]+|./gu) || [];
    for (const token of tokens) {
      const parts = context.measureText(token).width > maxWidth ? Array.from(token) : [token];
      for (const part of parts) {
        if (current && context.measureText(current + part).width > maxWidth) {
          lines.push(current.trim());
          current = part.trimStart();
        } else {
          current += part;
        }
      }
    }
    if (current) lines.push(current.trim());
    return lines;
  }

  function drawPoster(result, scores, preview) {
    const canvas = node("canvas");
    canvas.width = 1080;
    canvas.height = 1440;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("当前浏览器无法绘制海报，请在系统浏览器中重试。");
    const styles = getComputedStyle(document.documentElement);
    const color = name => styles.getPropertyValue("--" + name).trim();
    const serif = color("display");
    const sans = color("body");
    const paper = color("paper");
    const tint = color("paper-detail");
    const ink = color("paper-ink");
    const accent = color("paper-accent");
    const stroke = color("paper-line");
    const left = 98;
    const right = 982;
    const width = right - left;
    const dimensions = config.dimensions;

    const background = ctx.createLinearGradient(0, 0, 1080, 1440);
    background.addColorStop(0, paper);
    background.addColorStop(.75, paper);
    background.addColorStop(1, tint);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, 1080, 1440);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, 17, 1440);
    ctx.textBaseline = "top";
    ctx.lineWidth = 2;

    const rule = y => {
      ctx.strokeStyle = stroke;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
    };
    const print = (value, y, size, paint, family = sans, weight = 500, spacing = 1.3) => {
      ctx.font = String(weight) + " " + size + "px " + family;
      ctx.fillStyle = paint;
      const lines = wrapText(ctx, value, width);
      lines.forEach((line, index) => ctx.fillText(line, left, y + index * size * spacing));
      return y + lines.length * size * spacing;
    };

    let y = print(config.title, 88, 32, accent, sans, 650);
    rule(y + 14);
    y = print(preview ? "示例结果" : photoMode ? "你的主季型" : "你的结果档案", y + 42, 28, accent);
    y = print(result.title, y + 12, 90, ink, serif, 700, 1.15);
    y = print(result.descriptor, y + 14, 33, accent);
    if (!photoMode) y = print(highestDescription(scores), y + 12, 27, accent);
    y = print("「" + result.quote + "」", y + 38, 42, ink, serif, 700);
    y += 36;

    if (photoMode) {
      y = print("推荐色卡", y, 29, accent);
      const gap = 12;
      const swatchWidth = (width - (result.palette.length - 1) * gap) / result.palette.length;
      result.palette.forEach((swatch, index) => {
        ctx.fillStyle = swatch;
        ctx.fillRect(left + index * (swatchWidth + gap), y + 8, swatchWidth, 104);
      });
      y += 145;
    }

    if (report.usesRadar) {
      const panelTop = y;
      const centerX = left + 244;
      const centerY = panelTop + 235;
      const radius = 154;
      const angle = i => -Math.PI / 2 + i * 2 * Math.PI / dimensions.length;
      const mark = (i, scale) => [centerX + radius * Math.cos(angle(i)) * scale, centerY + radius * Math.sin(angle(i)) * scale];
      const polygon = scales => {
        ctx.beginPath();
        scales.forEach((scale, i) => {
          const point = mark(i, scale);
          if (i === 0) ctx.moveTo(...point);
          else ctx.lineTo(...point);
        });
        ctx.closePath();
      };
      ctx.fillStyle = tint;
      ctx.fillRect(left, panelTop, width, 440);
      ctx.strokeStyle = stroke;
      for (const level of [.34, .67, 1]) {
        polygon(dimensions.map(() => level));
        ctx.stroke();
      }
      for (const [index] of dimensions.entries()) {
        ctx.beginPath();
        ctx.moveTo(centerX, centerY);
        ctx.lineTo(...mark(index, 1));
        ctx.stroke();
      }
      polygon(dimensions.map(({ id }) => scores[id] / 100));
      ctx.save();
      ctx.globalAlpha = .23;
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.font = "700 26px " + sans;
      ctx.fillStyle = accent;
      ctx.fillText("维度分布", left + 505, panelTop + 34);
      for (const [i, {id, label}] of dimensions.entries()) {
        const row = panelTop + 86 + i * 45;
        ctx.font = "600 25px " + sans;
        ctx.fillStyle = ink;
        ctx.fillText(label, left + 505, row);
        const number = String(scores[id]);
        ctx.fillText(number, right - 36 - ctx.measureText(number).width, row);
      }
    } else {
      rule(y);
      y = print(photoMode ? "三轴对比" : "维度分布", y + 18, 29, accent);
      for (const { id, label } of dimensions) {
        ctx.font = "600 27px " + sans;
        ctx.fillStyle = ink;
        ctx.fillText(label, left, y);
        const number = scores[id] + " / 100";
        ctx.fillText(number, right - ctx.measureText(number).width, y);
        ctx.fillStyle = tint;
        ctx.fillRect(left, y + 37, width, 6);
        ctx.fillStyle = accent;
        ctx.fillRect(left, y + 37, width * scores[id] / 100, 6);
        y += 62;
      }
    }

    rule(1283);
    print("仅供趣味娱乐与自我探索参考。", 1310, 26, ink);
    return canvas;
  }

  async function makePoster(result, scores, control, target, preview) {
    control.disabled = true;
    try {
      const canvas = drawPoster(result, scores, preview);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      if (!target.isConnected) return;
      if (posterURL) URL.revokeObjectURL(posterURL);
      posterURL = blob ? URL.createObjectURL(blob) : null;
      const href = posterURL || canvas.toDataURL("image/png");
      const previewImage = node("img", "poster-img");
      previewImage.src = href;
      previewImage.alt = result.title + " 的结果海报";
      const download = node("a", "primary", "下载 PNG");
      download.href = href;
      download.download = config.id + "-result.png";
      target.replaceChildren(
        node("p", "lead", "可长按图片保存，也可点击下载 PNG。"),
        previewImage,
        download,
      );
      target.hidden = false;
      previewImage.addEventListener("load", () => {
        if (target.isConnected) target.scrollIntoView({ block: "nearest" });
      }, { once: true });
    } catch (error) {
      target.replaceChildren(node("p", "error", error.message || "海报生成失败，请重试。"));
      target.hidden = false;
    } finally {
      control.disabled = false;
    }
  }

  continueTest(false);
})();
