// Temporary in-page editor. Every element with [data-slot] becomes a box you can type in
// and/or drop images and documents into. Edits are saved through editor-server.js to content/.
// When the content is final it gets baked into the HTML and this script is removed.

(async function () {
  const root = document.documentElement;
  // ?ep-export=1: loaded by the Export button in a hidden frame; render the final look only.
  const exportFrame = new URLSearchParams(location.search).has("ep-export");
  let content;
  // "server": editor-server.js saves to content/. "browser": no server (e.g. GitHub Pages),
  // so edits and uploaded files are kept in this browser (IndexedDB) until exported.
  let mode = "server";
  try {
    const r = await fetch("/api/content", { cache: "no-store" });
    if (!r.ok) throw new Error();
    content = await r.json();
  } catch {
    if (location.protocol === "http:" || location.protocol === "https:") {
      try {
        content = await BrowserStore.loadContent();
        mode = "browser";
      } catch (e) {
        console.warn("Browser storage unavailable", e);
      }
    }
  }
  if (!content) {
    root.classList.add("no-editor");
    console.info("E-portfolio editor is off: start it with `node editor-server.js` to edit.");
    // Say so on the page, so it doesn't just look finished.
    const note = document.createElement("div");
    note.className = "ep-off-note";
    note.setAttribute("role", "status");
    note.style.cssText = "position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:60;max-width:min(640px,calc(100vw - 24px));" +
      "padding:12px 18px;border-radius:12px;background:#14161a;color:#faead5;font:500 15px/1.45 Inter,system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);text-align:center";
    note.textContent = location.protocol === "file:"
      ? "Editing mode is off because this page was opened as a file. Close it and double-click \u201cStart Editor.cmd\u201d in this folder instead."
      : "Editing mode is off because this browser won\u2019t let the page save anything. Try another browser, or leave private browsing.";
    document.body.appendChild(note);
    return;
  }

  /* ---------- toolbar ---------- */
  const bar = document.createElement("div");
  bar.className = "ep-toolbar";
  const savedText = mode === "browser" ? "Saved in this browser" : "All changes saved";
  bar.innerHTML = `
    <span class="ep-dot" aria-hidden="true"></span>
    <span class="ep-status" role="status">${savedText}</span>
    ${mode === "browser" ? `<button type="button" class="ep-export" title="Download the finished site as a .zip, ready to upload to GitHub Pages">Export site</button>` : ""}
    <button type="button" class="ep-toggle"></button>`;
  if (!exportFrame) document.body.appendChild(bar);
  const statusEl = bar.querySelector(".ep-status");
  const toggle = bar.querySelector(".ep-toggle");
  const exportBtn = bar.querySelector(".ep-export");
  if (exportBtn) exportBtn.addEventListener("click", () => exportSite());

  // A page with <body data-final-look> opens in the final look and remembers its own toggle.
  const finalLook = document.body.hasAttribute("data-final-look");
  const modeKey = finalLook ? "ep-edit:" + location.pathname : "ep-edit";
  let editing = exportFrame ? false : finalLook ? localStorage.getItem(modeKey) === "on" : localStorage.getItem(modeKey) !== "off";
  function applyMode() {
    root.classList.toggle("ep-editing", editing);
    toggle.textContent = editing ? "Preview final look" : "Back to editing";
    document.querySelectorAll("[data-slot]").forEach((el) => el._render && el._render());
  }
  toggle.addEventListener("click", () => {
    editing = !editing;
    localStorage.setItem(modeKey, editing ? "on" : "off");
    applyMode();
  });

  /* ---------- saving ---------- */
  let pending = 0;
  function setStatus(text, state) {
    statusEl.textContent = text;
    bar.dataset.state = state || "";
  }
  async function save(id, value) {
    content[id] = value;
    if (exportFrame) return;
    pending++;
    setStatus("Saving…", "busy");
    try {
      if (mode === "browser") {
        await BrowserStore.saveSlot(id, value);
      } else {
        const r = await fetch("/api/slot/" + encodeURIComponent(id), {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value),
        });
        if (!r.ok) throw new Error(r.status);
      }
      if (--pending === 0) setStatus(savedText, "");
    } catch (e) {
      pending--;
      setStatus(mode === "browser" ? "Not saved. This browser may be out of storage space." : "Not saved. Is editor-server.js running?", "error");
    }
  }
  function debounce(fn, ms) {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  }
  async function upload(file) {
    if (mode === "browser") return BrowserStore.addFile(file);
    const r = await fetch("/api/upload?name=" + encodeURIComponent(file.name), { method: "POST", body: file });
    if (!r.ok) throw new Error("upload failed");
    const { src } = await r.json();
    return { src, name: file.name, type: file.type || "" };
  }

  /* ---------- rendering helpers ---------- */
  function mediaEl(f, pdfView, pdfDownload) {
    const type = f.type || "";
    const lower = f.name.toLowerCase();
    if (type.startsWith("image/")) {
      const img = document.createElement("img");
      img.src = f.src; img.alt = f.alt || ""; img.loading = "lazy";
      return img;
    }
    if (type === "application/pdf" || lower.endsWith(".pdf")) {
      const wrap = document.createElement("div");
      wrap.className = "pdf";
      wrap.innerHTML = `<div class="file-links">
          ${pdfDownload ? `<a class="file-link" href="${f.src}" download="${escapeHtml(f.name)}">Download ↓</a>` : ""}
          <a class="file-link" href="${f.src}" target="_blank" rel="noopener">Open ${escapeHtml(f.name)} ↗</a>
        </div>
        <object data="${f.src}${pdfView ? "#" + pdfView : ""}" type="application/pdf"><p class="pdf-fallback">This browser can’t show the PDF on the page. <a href="${f.src}" target="_blank" rel="noopener">Open the PDF</a></p></object>`;
      return wrap;
    }
    if (type.startsWith("video/")) {
      const v = document.createElement("video");
      v.src = f.src; v.controls = true;
      return v;
    }
    const a = document.createElement("a");
    a.className = "file-card"; a.href = f.src; a.download = f.name;
    a.textContent = "⬇ " + f.name;
    return a;
  }
  function escapeHtml(s) {
    return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }
  const isBlank = (html) => {
    const d = document.createElement("div");
    d.innerHTML = html || "";
    return d.textContent.trim() === "" && !d.querySelector("img");
  };

  /* ---------- single-line slots (titles) ---------- */
  function setupLine(el) {
    const id = el.dataset.slot;
    const fallback = el.dataset.default || "";
    const value = Object.assign({}, content[id]);
    // formatted titles keep their HTML; an emptied title falls back to the default text
    if (value.text && value.html) el.innerHTML = value.html; else el.textContent = value.text || fallback;
    applyAlign(el, value.align, true);
    const commit = debounce(() => {
      value.text = el.textContent.trim();
      value.html = value.text ? el.innerHTML : "";
      save(id, value);
    }, 500);
    el._align = () => value.align || "left";
    el._setAlign = (a) => {
      if (a === "left") delete value.align; else value.align = a;
      applyAlign(el, value.align, true);
      save(id, value);
    };
    el.addEventListener("input", commit);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); el.blur(); } });
    el.addEventListener("paste", plainPaste);
    el.addEventListener("blur", () => { if (!el.textContent.trim()) el.textContent = fallback; });
    el._render = () => {
      el.contentEditable = editing ? "true" : "false";
      el.spellcheck = editing;
    };
    if (el.dataset.hint) el.setAttribute("data-hint-label", el.dataset.hint);
  }

  // left / center / right for a block that is narrower than its row (an image, a title).
  // shrinkWrap: the element sizes to its content (titles), so it becomes a table to be centred.
  function applyAlign(el, a, shrinkWrap) {
    const moved = a === "center" || a === "right";
    el.style.marginLeft = moved ? "auto" : "";
    el.style.marginRight = a === "center" ? "auto" : "";
    if (shrinkWrap) el.style.display = moved ? "table" : "";
  }

  function plainPaste(e) {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData("text/plain");
    document.execCommand("insertText", false, text);
  }

  /* ---------- cropping (images shown in fixed-shape frames) ---------- */
  // crop = { x, y, zoom, a }: x/y = centre of the visible area (0..1 of the image),
  // zoom >= 1 (1 = just fills the frame), a = image width / height.
  const FRAME = { picker: 1, tile: 1, photo: 4 / 3 };
  function cropBox(crop, F) {
    const s = crop.zoom * Math.max(F / crop.a, 1);
    const W = (crop.a * s) / F, H = s;                      // image size in frame widths / heights
    const cx = Math.min(Math.max(crop.x, 0.5 / W), 1 - 0.5 / W);
    const cy = Math.min(Math.max(crop.y, 0.5 / H), 1 - 0.5 / H);
    return { W, H, cx, cy };
  }
  // width / height of an image file, loaded once and remembered; calls back when it first becomes known
  const aspects = new Map();
  function naturalAspect(src, onKnown) {
    if (aspects.has(src)) return aspects.get(src);
    aspects.set(src, null);
    const probe = new Image();
    probe.onload = () => {
      aspects.set(src, probe.naturalWidth / probe.naturalHeight);
      onKnown();
      window.dispatchEvent(new Event("resize")); // let the page re-line things up
    };
    probe.src = src;
    return null;
  }

  function applyCrop(img, crop, F) {
    if (!crop || !F) return;
    const { W, H, cx, cy } = cropBox(crop, F);
    Object.assign(img.style, {
      position: "absolute", maxWidth: "none", objectFit: "fill",
      width: W * 100 + "%", height: H * 100 + "%",
      left: (0.5 - cx * W) * 100 + "%", top: (0.5 - cy * H) * 100 + "%",
    });
  }

  // F = the frame shape (width / height) the image is shown in. Pass null for boxes that show
  // images at their own shape: then the crop window also lets you pick the shape (saved as crop.F).
  const SHAPES = [["Original", 0], ["Square", 1], ["4:3", 4 / 3], ["3:2", 3 / 2], ["16:9", 16 / 9], ["3:4", 3 / 4], ["2:3", 2 / 3]];
  function openCropper(file, fixedF, onSave) {
    const free = !fixedF;
    let F = fixedF || 1;
    const overlay = document.createElement("div");
    overlay.className = "crop-overlay";
    overlay.innerHTML = `
      <div class="crop-dialog" role="dialog" aria-label="Crop image">
        <div class="crop-title">Crop image</div>
        ${free ? `<div class="crop-shapes" role="group" aria-label="Shape">${SHAPES.map(([label, v]) =>
          `<button type="button" data-shape="${v}">${label}</button>`).join("")}</div>` : ""}
        <div class="crop-frame"><img alt="" draggable="false"></div>
        <label class="crop-zoom">Zoom <input type="range" min="1" max="4" step="0.01"></label>
        <div class="crop-help">Drag the image to move it. Scroll or use the slider to zoom.</div>
        <div class="crop-buttons">
          <button type="button" data-act="reset">Reset</button>
          <span></span>
          <button type="button" data-act="cancel">Cancel</button>
          <button type="button" data-act="save" class="primary">Save crop</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const frame = overlay.querySelector(".crop-frame");
    const img = frame.querySelector("img");
    const zoom = overlay.querySelector("input[type=range]");
    let crop;
    const setFrame = () => {
      frame.style.aspectRatio = F; frame.style.setProperty("--f", F);
      overlay.querySelectorAll("[data-shape]").forEach((b) => {
        const v = +b.dataset.shape || crop?.a;
        b.classList.toggle("on", !!v && Math.abs(v - F) < 0.005);
      });
    };
    const draw = () => { zoom.value = crop.zoom; applyCrop(img, crop, F); };
    const settle = () => { const b = cropBox(crop, F); crop.x = b.cx; crop.y = b.cy; };
    img.onload = () => {
      const a = img.naturalWidth / img.naturalHeight;
      crop = file.crop ? Object.assign({}, file.crop, { a }) : { x: 0.5, y: 0.5, zoom: 1, a };
      if (free) F = (file.crop && file.crop.F) || a;
      setFrame(); draw();
    };
    setFrame();
    img.src = file.src;

    let drag = null;
    frame.addEventListener("pointerdown", (e) => {
      if (!crop) return;
      frame.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY };
    });
    frame.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const r = frame.getBoundingClientRect();
      const { W, H } = cropBox(crop, F);
      crop.x -= (e.clientX - drag.x) / (r.width * W);
      crop.y -= (e.clientY - drag.y) / (r.height * H);
      drag = { x: e.clientX, y: e.clientY };
      settle(); draw();
    });
    const end = () => { drag = null; };
    frame.addEventListener("pointerup", end);
    frame.addEventListener("pointercancel", end);
    const setZoom = (z) => { crop.zoom = Math.min(4, Math.max(1, z)); settle(); draw(); };
    zoom.addEventListener("input", () => crop && setZoom(+zoom.value));
    frame.addEventListener("wheel", (e) => { e.preventDefault(); if (crop) setZoom(crop.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });

    const close = () => { overlay.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    overlay.addEventListener("click", (e) => {
      const t = e.target, act = t.dataset && t.dataset.act;
      if (t === overlay || act === "cancel") close();
      else if (t.dataset && t.dataset.shape !== undefined && crop) { F = +t.dataset.shape || crop.a; setFrame(); settle(); draw(); }
      else if (act === "reset" && crop) { crop = { x: 0.5, y: 0.5, zoom: 1, a: crop.a }; if (free) F = crop.a; setFrame(); draw(); }
      else if (act === "save" && crop) {
        const r = (n) => Math.round(n * 10000) / 10000;
        const out = { x: r(crop.x), y: r(crop.y), zoom: r(crop.zoom), a: r(crop.a) };
        if (free) out.F = r(F);
        onSave(out);
        close();
      }
    });
  }

  // Enlarged view of an image exactly as cropped in its frame (not the full photo).
  function openLightbox(file, F) {
    const overlay = document.createElement("div");
    overlay.className = "lightbox";
    overlay.innerHTML = `<div class="lightbox-frame" style="--f:${F}"><img alt="${escapeHtml(file.alt || "")}"></div>
      <button type="button" class="lightbox-close" aria-label="Close">✕</button>`;
    const img = overlay.querySelector("img");
    img.src = file.src;
    applyCrop(img, file.crop, F);
    const close = () => { overlay.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    overlay.addEventListener("click", close);
    document.body.appendChild(overlay);
    overlay.querySelector(".lightbox-close").focus();
  }

  /* ---------- resizing ---------- */
  // Drag handle in the corner of an image while editing. onMove(event) returns the label to show;
  // onDone() saves; double-clicking the handle calls onReset().
  function addResizer(fig, side, onMove, onDone, onReset) {
    const h = document.createElement("span");
    h.className = "resize-handle " + side;
    h.title = "Drag to resize (double-click to reset)";
    const label = document.createElement("span");
    label.className = "resize-label";
    fig.append(h, label);
    h.addEventListener("click", (e) => e.stopPropagation());
    h.addEventListener("dblclick", (e) => { e.stopPropagation(); onReset(); });
    h.addEventListener("pointerdown", (e) => {
      e.preventDefault(); e.stopPropagation();
      h.setPointerCapture(e.pointerId);
      fig.classList.add("resizing");
      const move = (ev) => { label.textContent = onMove(ev); };
      const up = () => {
        h.removeEventListener("pointermove", move);
        h.removeEventListener("pointerup", up);
        h.removeEventListener("pointercancel", up);
        fig.classList.remove("resizing");
        onDone();
      };
      h.addEventListener("pointermove", move);
      h.addEventListener("pointerup", up);
      h.addEventListener("pointercancel", up);
    });
  }
  // An image at size% of its box. In a row of images the gaps are shared, so sizes adding
  // up to 100 fill the row exactly (e.g. 50 + 50, or 33 + 33 + 33).
  function applySize(fig, size, gap) {
    fig.classList.toggle("sized", !!size);
    fig.style.width = size ? `calc(${size}% - ${((gap || 0) * (1 - size / 100)).toFixed(2)}px)` : "";
  }

  /* ---------- rich slots (text + images/documents) ---------- */
  function setupRich(el) {
    const id = el.dataset.slot;
    const layout = el.dataset.layout || "text";
    const value = Object.assign({ html: "", files: [] }, content[id]);

    el.innerHTML = "";
    const hint = document.createElement("div");
    hint.className = "slot-hint";
    hint.textContent = el.dataset.hint || "";

    const media = document.createElement("div");
    media.className = "slot-media";

    const text = document.createElement("div");
    text.className = "slot-text";
    text.innerHTML = value.html;
    text.dataset.placeholder = layout === "text" ? "Click to type…" : "Optional caption or text…";
    text.addEventListener("paste", plainPaste);
    const commitText = debounce(() => {
      value.html = isBlank(text.innerHTML) ? "" : text.innerHTML;
      save(id, value);
      el._render();
    }, 600);
    text.addEventListener("input", commitText);

    // image/document boxes also get a text area above the images (saved as htmlAbove)
    const hasAboveField = layout === "gallery";
    const above = document.createElement("div");
    above.className = "slot-text slot-text-above";
    above.innerHTML = value.htmlAbove || "";
    above.dataset.placeholder = "Optional text above the images…";
    above.addEventListener("paste", plainPaste);
    above.addEventListener("input", debounce(() => {
      value.htmlAbove = isBlank(above.innerHTML) ? "" : above.innerHTML;
      if (!value.htmlAbove) delete value.htmlAbove;
      save(id, value);
      el._render();
    }, 600));

    const actions = document.createElement("div");
    actions.className = "slot-actions";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "+ Upload image or file";
    const input = document.createElement("input");
    input.type = "file"; input.multiple = true; input.hidden = true;
    input.accept = "image/*,.pdf,.doc,.docx,.ppt,.pptx,.xlsx,video/*";
    const tip = document.createElement("span");
    tip.className = "slot-tip";
    tip.textContent = "or drag & drop here";
    actions.append(btn, tip, input);
    btn.addEventListener("click", () => input.click());
    input.addEventListener("change", () => { addFiles(input.files); input.value = ""; });

    async function addFiles(list) {
      const files = [...list];
      if (!files.length) return;
      setStatus(`Uploading ${files.length} file${files.length > 1 ? "s" : ""}…`, "busy");
      try {
        for (const f of files) value.files.push(await upload(f));
        await save(id, value);
      } catch {
        setStatus("Upload failed. Is editor-server.js running?", "error");
      }
      el._render();
    }

    el.addEventListener("dragover", (e) => { if (!editing) return; e.preventDefault(); el.classList.add("drag"); });
    el.addEventListener("dragleave", (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove("drag"); });
    el.addEventListener("drop", (e) => {
      if (!editing) return;
      e.preventDefault(); el.classList.remove("drag");
      addFiles(e.dataTransfer.files);
    });

    if (layout === "thumb") { input.multiple = false; input.accept = "image/*"; btn.textContent = "+ Upload image"; }
    if (layout === "picker") { input.accept = "image/*"; btn.textContent = "+ Upload images"; }
    if (layout === "text") el.append(hint, text, media, actions);
    else if (hasAboveField) el.append(hint, above, media, text, actions);
    else el.append(hint, media, text, actions);

    // data-fit="whole" (picker): show each image in its own shape instead of a square
    // (also on photo/tile boxes: the image keeps its own shape and the crop window offers shapes)
    const whole = el.dataset.fit === "whole";
    const frameF = whole ? undefined : FRAME[layout];
    const aspectOf = (f) => (whole ? (f.crop && f.crop.F) || naturalAspect(f.src, () => el._render()) || 1 : 1);
    const cropFrameOf = (f) => (whole ? f.crop && f.crop.F : frameF);
    const isImage = (f) => (f.type || "").startsWith("image/");
    const cropFile = (f) => openCropper(f, frameF, (crop) => { f.crop = crop; save(id, value); el._render(); });

    // "picker": first image is the big one, the rest are small squares under it.
    // Clicking a square swaps it with the big image (and saves that choice while editing).
    function renderPicker() {
      media.innerHTML = "";
      const [main, ...rest] = value.files;
      if (!main) return;
      const fig = document.createElement("figure");
      fig.className = "media-item picker-main";
      // whole mode: every frame has one shape (the tallest image's), so swapping images never
      // changes the layout; each image sits whole inside its frame in a box of its own shape
      const A = whole ? Math.min(...value.files.map(aspectOf)) : 1;
      const fitted = (img, f) => {
        if (!whole) return img;
        const box = document.createElement("div");
        box.className = "fit-box";
        box.style.aspectRatio = aspectOf(f);
        box.appendChild(img);
        return box;
      };
      const mainImg = mediaEl(main);
      applyCrop(mainImg, main.crop, cropFrameOf(main));
      if (whole) fig.style.aspectRatio = A;
      fig.appendChild(fitted(mainImg, main));
      fig.classList.add("can-expand");
      fig.title = "Click to enlarge";
      fig.addEventListener("click", (e) => { if (!e.target.closest(".media-tools")) openLightbox(main, whole ? aspectOf(main) : frameF); });
      if (editing) {
        const tools = document.createElement("div");
        tools.className = "media-tools";
        const c = document.createElement("button");
        c.type = "button"; c.textContent = "✂"; c.title = "Crop";
        c.addEventListener("click", (e) => { e.stopPropagation(); cropFile(main); });
        tools.appendChild(c);
        const x = document.createElement("button");
        x.type = "button"; x.textContent = "✕"; x.title = "Remove";
        x.addEventListener("click", (e) => { e.stopPropagation(); value.files.splice(0, 1); save(id, value); el._render(); });
        tools.appendChild(x);
        fig.appendChild(tools);
      }
      media.appendChild(fig);
      media.classList.toggle("single", !rest.length);
      media.style.setProperty("--n", Math.max(rest.length, 3));
      if (whole) {
        // all frames share shape A; the CSS sizes the column so the small ones stack to the main's height
        const k = Math.max(rest.length, 3);
        media.style.setProperty("--a", A);
        media.style.setProperty("--s", k / A);
        media.dataset.fit = "whole";
      }
      if (!rest.length) return;
      const strip = document.createElement("div");
      strip.className = "picker-thumbs";
      rest.forEach((f, j) => {
        const i = j + 1;
        const b = document.createElement("button");
        b.type = "button"; b.className = "picker-thumb"; b.title = "Show this image";
        const img = document.createElement("img");
        img.src = f.src; img.alt = f.alt || "";
        applyCrop(img, f.crop, cropFrameOf(f));
        if (whole) b.style.aspectRatio = A;
        b.appendChild(fitted(img, f));
        b.addEventListener("click", () => {
          [value.files[0], value.files[i]] = [value.files[i], value.files[0]];
          if (editing) save(id, value);
          el._render();
        });
        if (editing) {
          const x = document.createElement("span");
          x.className = "picker-remove"; x.textContent = "✕"; x.title = "Remove";
          x.addEventListener("click", (e) => { e.stopPropagation(); value.files.splice(i, 1); save(id, value); el._render(); });
          const c = document.createElement("span");
          c.className = "picker-remove picker-crop"; c.textContent = "✂"; c.title = "Crop";
          c.addEventListener("click", (e) => { e.stopPropagation(); cropFile(f); });
          b.append(c, x);
        }
        strip.appendChild(b);
      });
      media.appendChild(strip);
    }

    const intro = el.closest(".project-intro");
    const mediaGap = () => parseFloat(getComputedStyle(media).columnGap) || 0;

    el._render = () => {
      media.innerHTML = "";
      // the small image beside a description: its size is the width of that column
      if (layout === "thumb" && intro) {
        if (value.colWidth) intro.style.setProperty("--side-w", value.colWidth + "px");
        else intro.style.removeProperty("--side-w");
      }
      if (layout === "picker") renderPicker();
      else value.files.forEach((f, i) => {
        const fig = document.createElement("figure");
        fig.className = "media-item";
        const m = mediaEl(f, el.dataset.pdfView, el.hasAttribute("data-pdf-download"));
        if (isImage(f) && f.crop) {
          // fixed-shape boxes use their own shape; the others use the shape picked when cropping
          const F = frameF || f.crop.F;
          if (F) { applyCrop(m, f.crop, F); if (!frameF) { fig.style.aspectRatio = F; fig.classList.add("cropped"); } }
        }
        fig.appendChild(m);
        // data-link: in the final look the image is a link to that page (while editing, clicks edit)
        if (!editing && el.dataset.link && isImage(f)) {
          const a = document.createElement("a");
          a.className = "media-link";
          a.href = el.dataset.link;
          const label = el.closest("figure")?.querySelector("figcaption")?.textContent.replace(/[→s]+$/, "").trim();
          a.setAttribute("aria-label", label || "Open page");
          fig.appendChild(a);
          fig.classList.add("is-link");
        }
        if (isImage(f) && layout !== "thumb") {
          applySize(fig, f.size, mediaGap());
          applyAlign(fig, f.align);
          fig.classList.add("alignable");
          fig._align = () => f.align || "left";
          fig._setAlign = (a) => {
            if (a === "left") delete f.align; else f.align = a;
            applyAlign(fig, f.align);
            save(id, value);
          };
        }
        if (editing && isImage(f)) {
          if (layout === "thumb" && intro) {
            addResizer(fig, "left", (ev) => {
              const w = Math.round(Math.min(Math.max(fig.getBoundingClientRect().right - ev.clientX, 120), intro.clientWidth * 0.6));
              value.colWidth = w;
              intro.style.setProperty("--side-w", w + "px");
              return w + "px";
            }, () => save(id, value), () => { delete value.colWidth; save(id, value); el._render(); });
          } else {
            addResizer(fig, "right", (ev) => {
              const box = media.getBoundingClientRect(), r = fig.getBoundingClientRect();
              f.size = Math.round(Math.min(Math.max((ev.clientX - r.left) / box.width * 100, 10), 100));
              applySize(fig, f.size, mediaGap());
              return f.size + "%";
            }, () => save(id, value), () => { delete f.size; save(id, value); el._render(); });
          }
        }
        if (editing) {
          const tools = document.createElement("div");
          tools.className = "media-tools";
          const mk = (label, title, fn, disabled) => {
            const b = document.createElement("button");
            b.type = "button"; b.textContent = label; b.title = title; b.disabled = !!disabled;
            b.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
            tools.appendChild(b);
          };
          const move = (d) => {
            const [it] = value.files.splice(i, 1);
            value.files.splice(i + d, 0, it);
            save(id, value); el._render();
          };
          if (value.files.length > 1) {
            mk("←", "Move earlier", () => move(-1), i === 0);
            mk("→", "Move later", () => move(1), i === value.files.length - 1);
          }
          if (isImage(f)) mk("✂", "Crop", () => cropFile(f));
          mk("✕", "Remove", () => {
            value.files.splice(i, 1);
            save(id, value); el._render();
          });
          fig.appendChild(tools);
        }
        media.appendChild(fig);
      });
      const hasText = !isBlank(value.html);
      const hasAbove = hasAboveField && !isBlank(value.htmlAbove);
      const empty = !hasText && !hasAbove && value.files.length === 0;
      above.contentEditable = editing ? "true" : "false";
      above.hidden = !editing && !hasAbove;
      media.hidden = value.files.length === 0;
      text.contentEditable = editing ? "true" : "false";
      text.hidden = !editing && !hasText;
      el.classList.toggle("is-empty", empty);
      el.classList.toggle("has-media", value.files.length > 0);
      el.dataset.count = value.files.length;
    };
  }

  /* ---------- YouTube slots (paste a link, get a player) ---------- */
  function youtubeId(url) {
    const m = String(url || "").trim().match(
      /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/))([\w-]{11})/
    );
    return m ? m[1] : (/^[\w-]{11}$/.test(String(url || "").trim()) ? url.trim() : "");
  }
  function setupYoutube(el) {
    const id = el.dataset.slot;
    const value = Object.assign({ url: "" }, content[id]);
    el.innerHTML = "";
    const hint = document.createElement("div");
    hint.className = "slot-hint";
    hint.textContent = el.dataset.hint || "";
    const row = document.createElement("div");
    row.className = "slot-actions yt-input";
    const input = document.createElement("input");
    input.type = "url";
    input.placeholder = "Paste a YouTube link, e.g. https://youtu.be/…";
    input.value = value.url;
    const msg = document.createElement("span");
    msg.className = "slot-tip";
    row.append(input, msg);
    const player = document.createElement("div");
    player.className = "yt-player";
    el.append(hint, row, player);

    let shownId = null;
    const commit = debounce(() => {
      value.url = input.value.trim();
      save(id, value);
      el._render();
    }, 500);
    input.addEventListener("input", commit);

    el._render = () => {
      const vid = youtubeId(value.url);
      msg.textContent = value.url && !vid ? "That doesn't look like a YouTube link." : "";
      if (vid !== shownId) {
        shownId = vid;
        player.innerHTML = vid
          ? `<iframe src="https://www.youtube-nocookie.com/embed/${vid}" title="YouTube video player"
               allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
               referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`
          : "";
      }
      player.hidden = !vid;
      el.classList.toggle("is-empty", !vid);
    };
  }

  /* ---------- formatting toolbar (simple word processor) ---------- */
  // Floats above the box being edited. Works on text boxes, titles, and a clicked image
  // (images only take alignment).
  function setupFormatBar() {
    const svg = (d) => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
    const ICON = {
      undo: svg("M6 4 3 7l3 3M3 7h6.5a3.5 3.5 0 0 1 0 7H8"),
      redo: svg("M10 4l3 3-3 3M13 7H6.5a3.5 3.5 0 0 0 0 7H8"),
      left: svg("M2 3h12M2 6.5h8M2 10h12M2 13.5h8"),
      center: svg("M2 3h12M4 6.5h8M2 10h12M4 13.5h8"),
      right: svg("M2 3h12M6 6.5h8M2 10h12M6 13.5h8"),
      justify: svg("M2 3h12M2 6.5h12M2 10h12M2 13.5h12"),
      ul: svg("M6 4h8M6 8h8M6 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01"),
      ol: svg("M6 4h8M6 8h8M6 12h8M2 2.5h1v3M2 10h2l-2 3h2"),
      outdent: svg("M2 3h12M7 6.5h7M7 10h7M2 13.5h12M5 6.5 2.5 8.25 5 10"),
      indent: svg("M2 3h12M7 6.5h7M7 10h7M2 13.5h12M2.5 6.5 5 8.25 2.5 10"),
      link: svg("M6.5 9.5l3-3M7 4.5l1-1a2.8 2.8 0 0 1 4 4l-1 1M9 11.5l-1 1a2.8 2.8 0 0 1-4-4l1-1"),
      unlink: svg("M7 4.5l1-1a2.8 2.8 0 0 1 4 4l-1 1M9 11.5l-1 1a2.8 2.8 0 0 1-4-4l1-1M2 2l12 12"),
      clear: svg("M3 3h8M7 3l-2 10M9 9l5 5M14 9l-5 5"),
    };
    const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 96];
    // colour palettes, laid out like the ones in Google Docs / Word
    const SITE_COLORS = [["Ink", "#14161a"], ["Penn State blue", "#1e407c"], ["Red", "#c8102e"], ["Gray", "#5d6470"], ["Apricot", "#f2dfc6"], ["White", "#ffffff"]];
    const PALETTE = [
      "#000000 #434343 #666666 #999999 #b7b7b7 #cccccc #d9d9d9 #efefef #f3f3f3 #ffffff",
      "#980000 #ff0000 #ff9900 #ffff00 #00ff00 #00ffff #4a86e8 #0000ff #9900ff #ff00ff",
      "#e6b8af #f4cccc #fce5cd #fff2cc #d9ead3 #d0e0e3 #c9daf8 #cfe2f3 #d9d2e9 #ead1dc",
      "#dd7e6b #ea9999 #f9cb9c #ffe599 #b6d7a8 #a2c4c9 #a4c2f4 #9fc5e8 #b4a7d6 #d5a6bd",
      "#cc4125 #e06666 #f6b26b #ffd966 #93c47d #76a5af #6d9eeb #6fa8dc #8e7cc3 #c27ba0",
      "#a61c00 #cc0000 #e69138 #f1c232 #6aa84f #45818e #3c78d8 #3d85c6 #674ea7 #a64d79",
      "#85200c #990000 #b45f06 #bf9000 #38761d #134f5c #1155cc #0b5394 #351c75 #741b47",
      "#5b0f00 #660000 #783f04 #7f6000 #274e13 #0c343d #1c4587 #073763 #20124d #4c1130",
    ].map((r) => r.split(" "));
    const CUSTOM_KEY = "ep-custom-colors";
    const FONTS = [
      ["Default", "inherit"], ["Inter", "Inter, sans-serif"], ["Space Grotesk", "'Space Grotesk', sans-serif"],
      ["Caveat (handwritten)", "Caveat, cursive"], ["Georgia (serif)", "Georgia, serif"], ["Courier (mono)", "'Courier New', monospace"],
    ];
    const BLOCKS = [["p", "Normal text"], ["h2", "Heading"], ["h3", "Subheading"], ["blockquote", "Quote"]];

    const bar = document.createElement("div");
    bar.className = "fmt-bar";
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Text formatting");
    bar.hidden = true;
    const b = (cmd, title, inner, cls = "") =>
      `<button type="button" data-cmd="${cmd}" title="${title}" class="${cls}"><span>${inner}</span></button>`;
    bar.innerHTML = `
      <div class="fmt-group">${b("undo", "Undo (Ctrl+Z)", ICON.undo)}${b("redo", "Redo (Ctrl+Y)", ICON.redo)}</div>
      <div class="fmt-group" data-text>
        <select data-sel="block" title="Text style" data-rich>${BLOCKS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>
        <select data-sel="font" title="Font">${FONTS.map(([l, v]) => `<option value="${v}">${l}</option>`).join("")}</select>
        <div class="fmt-size">${b("sizeDown", "Decrease size", "−")}<input type="text" inputmode="decimal" data-size-input aria-label="Text size" title="Text size: type any number, then press Enter">${b("sizeMenu", "Pick a size", "▾", "fmt-caret")}${b("sizeUp", "Increase size", "+")}</div>
      </div>
      <div class="fmt-group" data-text>
        ${b("bold", "Bold (Ctrl+B)", "<b>B</b>")}${b("italic", "Italic (Ctrl+I)", "<i>I</i>")}
        ${b("underline", "Underline (Ctrl+U)", "<u>U</u>")}${b("strikeThrough", "Strikethrough", "<s>S</s>")}
        ${b("superscript", "Superscript", "x<sup>2</sup>")}${b("subscript", "Subscript", "x<sub>2</sub>")}
      </div>
      <div class="fmt-group" data-text>
        ${b("foreMenu", "Text color", "<span class='fmt-a'>A</span><span class='fmt-swatch' data-swatch='fore'></span>", "fmt-color")}
        ${b("hiliteMenu", "Highlight color", "<span class='fmt-hl'>ab</span><span class='fmt-swatch' data-swatch='hilite'></span>", "fmt-color")}
      </div>
      <div class="fmt-group" data-align>
        ${b("justifyLeft", "Align left", ICON.left)}${b("justifyCenter", "Center", ICON.center)}
        ${b("justifyRight", "Align right", ICON.right)}${b("justifyFull", "Justify", ICON.justify, "rich-only")}
      </div>
      <div class="fmt-group" data-text data-rich>
        ${b("insertUnorderedList", "Bulleted list", ICON.ul)}${b("insertOrderedList", "Numbered list", ICON.ol)}
        ${b("outdent", "Decrease indent", ICON.outdent)}${b("indent", "Increase indent", ICON.indent)}
      </div>
      <div class="fmt-group" data-text>
        ${b("createLink", "Add link", ICON.link)}${b("unlink", "Remove link", ICON.unlink)}
        ${b("removeFormat", "Clear formatting", ICON.clear)}
      </div>`;
    document.body.appendChild(bar);

    let target = null;   // the text box / title being edited
    let image = null;    // or a clicked image
    let range = null;    // last selection inside target

    const editableOf = (node) => {
      const n = node && (node.nodeType === 1 ? node : node.parentElement);
      const t = n && n.closest(".slot-text, [data-kind='line']");
      return t && t.isContentEditable ? t : null;
    };
    const isTitle = () => target && target.dataset.kind === "line";

    function show() {
      bar.hidden = !(editing && (target || image));
      if (bar.hidden) return;
      bar.classList.toggle("mode-image", !!image);
      bar.classList.toggle("mode-title", !image && isTitle());
      place(); refresh();
    }
    function hide() {
      closePop();
      target = null; range = null;
      selectImage(null);
      bar.hidden = true;
    }
    function selectImage(fig) {
      if (image) image.classList.remove("fmt-selected");
      image = fig;
      if (image) image.classList.add("fmt-selected");
    }

    // Above the box being edited, kept on screen and below the site header.
    function place() {
      const box = (image || (isTitle() ? target : target.closest("[data-slot]")) || target).getBoundingClientRect();
      const header = document.querySelector(".site-header");
      const minTop = (header ? header.getBoundingClientRect().bottom : 0) + 8;
      const h = bar.offsetHeight, w = bar.offsetWidth;
      let top = box.top - h - 10;
      if (top < minTop) top = minTop;
      if (top > window.innerHeight - h - 8) top = window.innerHeight - h - 8;
      const left = Math.min(Math.max(box.left, 8), window.innerWidth - w - 8);
      bar.style.top = top + "px";
      bar.style.left = Math.max(8, left) + "px";
    }

    const restore = () => {
      if (!target) return;
      target.focus({ preventScroll: true });
      if (range) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); }
    };
    const changed = () => target && target.dispatchEvent(new Event("input", { bubbles: true }));
    const exec = (cmd, val) => { restore(); document.execCommand("styleWithCSS", false, true); document.execCommand(cmd, false, val); };

    // execCommand only knows sizes 1-7: mark the text with size 7, then swap those for real sizes.
    function setSize(v) {
      if (!target) return;
      restore();
      document.execCommand("styleWithCSS", false, false);
      document.execCommand("fontSize", false, "7");
      document.execCommand("styleWithCSS", false, true);
      const sel = getSelection();
      let last = null;
      target.querySelectorAll('font[size="7"]').forEach((f) => {
        const span = document.createElement("span");
        span.style.fontSize = v === "inherit" ? "inherit" : +v / 16 + "rem";
        f.querySelectorAll("[style]").forEach((x) => x.style.removeProperty("font-size"));
        span.append(...f.childNodes);
        f.replaceWith(span);
        if (!last) { range = document.createRange(); range.setStartBefore(span); }
        last = span;
      });
      if (last) { range.setEndAfter(last); sel.removeAllRanges(); sel.addRange(range); }
      changed();
    }

    // the element where a selection starts (the first selected element, not its parent)
    const nodeAt = (r) => {
      let n = r.startContainer;
      if (n.nodeType === 1 && n.childNodes[r.startOffset] && !r.collapsed) n = n.childNodes[r.startOffset];
      return n.nodeType === 1 ? n : n.parentElement;
    };
    const currentPx = () => {
      const node = range && nodeAt(range);
      return node ? parseFloat(getComputedStyle(node).fontSize) : 16;
    };
    const fmtPx = (px) => String(Math.round(px * 10) / 10);
    const sizeInput = bar.querySelector("[data-size-input]");
    function applyTypedSize() {
      const v = parseFloat(sizeInput.value);
      if (!(v > 0)) { refresh(); return; }
      const px = Math.min(Math.max(v, 1), 400);
      if (sizeInput.dataset.shown === fmtPx(px)) return;
      setSize(px);
      setTimeout(refresh);
    }
    sizeInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); applyTypedSize(); restore(); }
      else if (e.key === "Escape") { e.preventDefault(); refresh(); restore(); }
    });
    sizeInput.addEventListener("change", applyTypedSize);
    sizeInput.addEventListener("focus", () => sizeInput.select());

    // remove a colour: mark the text with a throwaway colour, then strip it back out
    function resetColor() {
      exec("foreColor", "#010203");
      target.querySelectorAll("[style], font[color]").forEach((el) => {
        if (el.style.color === "rgb(1, 2, 3)") el.style.removeProperty("color");
        if (el.tagName === "FONT") el.removeAttribute("color");
        if ((el.tagName === "SPAN" || el.tagName === "FONT") && !el.attributes.length) el.replaceWith(...el.childNodes);
      });
      changed();
    }

    /* pop-up menus (size list, colour palettes) */
    const pop = document.createElement("div");
    pop.className = "fmt-pop";
    pop.hidden = true;
    document.body.appendChild(pop);
    pop.addEventListener("mousedown", (e) => { if (!e.target.closest("input")) e.preventDefault(); });
    function closePop() { pop.hidden = true; pop._anchor = null; pop.innerHTML = ""; }
    function openPop(anchor, content) {
      if (!pop.hidden && pop._anchor === anchor) return closePop();
      pop.innerHTML = "";
      pop.append(content);
      pop.hidden = false;
      pop._anchor = anchor;
      const r = anchor.getBoundingClientRect();
      let top = r.bottom + 6;
      if (top + pop.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - pop.offsetHeight - 6);
      pop.style.top = top + "px";
      pop.style.left = Math.min(Math.max(8, r.left), window.innerWidth - pop.offsetWidth - 8) + "px";
    }
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

    function sizeMenu() {
      const list = el("div", "pop-list");
      const now = fmtPx(currentPx());
      [["Default", "inherit"], ...SIZES.map((n) => [String(n), n])].forEach(([label, v]) => {
        const it = el("button", String(v) === now ? "on" : "", label);
        it.type = "button";
        it.addEventListener("click", () => { closePop(); setSize(v); setTimeout(refresh); });
        list.append(it);
      });
      return list;
    }

    function colorMenu(kind) {
      const fore = kind === "fore";
      const cmd = fore ? "foreColor" : "hiliteColor";
      const wrap = el("div", "pop-colors");
      const apply = (hex) => { closePop(); exec(cmd, hex); changed(); setTimeout(refresh); };
      const reset = el("button", "pal-reset", fore ? "Automatic (default color)" : "None (no highlight)");
      reset.type = "button";
      reset.prepend(el("span", "pal-reset-sw" + (fore ? " auto" : " none")));
      reset.addEventListener("click", () => { closePop(); if (fore) resetColor(); else { exec("hiliteColor", "transparent"); changed(); } setTimeout(refresh); });
      wrap.append(reset);
      const swatch = (hex, name) => {
        const sw = el("button", "pal-sw");
        sw.type = "button"; sw.title = name ? `${name} (${hex})` : hex;
        sw.style.background = hex;
        if (/^#(f[0-9a-f]){3}$/i.test(hex) || hex === "#ffffff") sw.classList.add("light");
        sw.addEventListener("click", () => apply(hex));
        return sw;
      };
      const grid = (hexes, extra = "") => { const g = el("div", "pal-grid " + extra); hexes.forEach((h) => g.append(Array.isArray(h) ? swatch(h[1], h[0]) : swatch(h))); return g; };
      wrap.append(el("div", "pal-label", "Site colors"), grid(SITE_COLORS));
      wrap.append(el("div", "pal-label", "Standard"), grid(PALETTE[0]), grid(PALETTE[1], "gap-after"));
      const tints = el("div", "pal-tints");
      PALETTE.slice(2).forEach((row) => tints.append(grid(row)));
      wrap.append(tints);
      const customs = JSON.parse(localStorage.getItem(CUSTOM_KEY) || "[]");
      const cg = grid(customs);
      const add = el("button", "pal-add", "+");
      add.type = "button"; add.title = "Custom color…";
      const picker = el("input", "pal-picker");
      picker.type = "color"; picker.value = customs[0] || "#1e407c";
      picker.addEventListener("change", () => {
        const hex = picker.value;
        localStorage.setItem(CUSTOM_KEY, JSON.stringify([hex, ...customs.filter((c) => c !== hex)].slice(0, 10)));
        apply(hex);
      });
      add.addEventListener("click", () => { try { picker.showPicker(); } catch { picker.click(); } });
      cg.append(add);
      wrap.append(el("div", "pal-label", "Custom"), cg, picker);
      return wrap;
    }

    function setAlign(a) {
      if (image) return image._setAlign(a);
      if (isTitle()) return target._setAlign(a);
      exec({ left: "justifyLeft", center: "justifyCenter", right: "justifyRight", full: "justifyFull" }[a]);
    }

    function refresh() {
      const st = (c) => { try { return document.queryCommandState(c); } catch { return false; } };
      const align = image ? image._align() : isTitle() ? target._align() : null;
      bar.querySelectorAll("[data-cmd]").forEach((btn) => {
        const c = btn.dataset.cmd;
        let on = false;
        if (/^justify/.test(c)) {
          const a = { justifyLeft: "left", justifyCenter: "center", justifyRight: "right", justifyFull: "full" }[c];
          on = align ? align === a : st(c);
        } else if (!image && ["bold", "italic", "underline", "strikeThrough", "superscript", "subscript", "insertUnorderedList", "insertOrderedList"].includes(c)) {
          on = st(c);
        }
        btn.classList.toggle("on", on);
      });
      if (image || !target) return;
      const node = range && nodeAt(range);
      if (!node) return;
      const cs = getComputedStyle(node);
      const blockSel = bar.querySelector("[data-sel=block]");
      const blk = node.closest("h2, h3, blockquote, p, li");
      blockSel.value = blk && target.contains(blk) && blk.tagName !== "LI" ? blk.tagName.toLowerCase() : "p";
      if (document.activeElement !== sizeInput) {
        sizeInput.value = fmtPx(parseFloat(cs.fontSize));
        sizeInput.dataset.shown = sizeInput.value;
      }
      const fam = cs.fontFamily.split(",")[0].replace(/['"]/g, "").trim().toLowerCase();
      const fontSel = bar.querySelector("[data-sel=font]");
      const match = FONTS.find(([, v]) => v.split(",")[0].replace(/'/g, "").toLowerCase() === fam);
      fontSel.value = match ? match[1] : "inherit";
      bar.querySelector("[data-swatch=fore]").style.background = cs.color;
      // highlight: nearest background colour set inside the box
      let hl = "";
      for (let n = node; n && n !== target && target.contains(n); n = n.parentElement) {
        const bg = getComputedStyle(n).backgroundColor;
        if (bg && bg !== "transparent" && !/rgba\(.*,\s*0\)$/.test(bg)) { hl = bg; break; }
      }
      const hs = bar.querySelector("[data-swatch=hilite]");
      hs.style.background = hl || "transparent";
      hs.classList.toggle("empty", !hl);
    }

    // keep the text selection when using the toolbar
    bar.addEventListener("mousedown", (e) => { if (!e.target.closest("select, input, label")) e.preventDefault(); });
    bar.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cmd]");
      if (!btn) return;
      const c = btn.dataset.cmd;
      if (!/Menu$/.test(c)) closePop();
      if (image && !/^justify/.test(c)) return;
      if (c === "sizeDown" || c === "sizeUp") {
        const px = currentPx();
        setSize(Math.max(1, c === "sizeUp" ? Math.floor(px) + 1 : Math.ceil(px) - 1));
        setTimeout(refresh);
        return;
      }
      if (c === "sizeMenu") return openPop(btn, sizeMenu());
      if (c === "foreMenu" || c === "hiliteMenu") return openPop(btn, colorMenu(c === "foreMenu" ? "fore" : "hilite"));
      if (/^justify/.test(c)) setAlign({ justifyLeft: "left", justifyCenter: "center", justifyRight: "right", justifyFull: "full" }[c]);
      else if (image) return;
      else if (c === "createLink") {
        const url = prompt("Link address (for example https://…)", "https://");
        if (url && url !== "https://") { exec("createLink", url.trim()); target.querySelectorAll("a[href]").forEach((a) => { a.target = "_blank"; a.rel = "noopener"; }); changed(); }
      } else if (c === "removeFormat") { exec("removeFormat"); exec("unlink"); }
      else exec(c);
      changed();
      setTimeout(() => { if (!bar.hidden) { place(); refresh(); } });
    });
    bar.addEventListener("change", (e) => {
      const el = e.target;
      if (!el.dataset.sel) return;
      if (el.dataset.sel === "block") { exec("formatBlock", `<${el.value}>`); changed(); }
      else if (el.dataset.sel === "font") { exec("fontName", el.value); changed(); }
      setTimeout(refresh);
    });

    document.addEventListener("selectionchange", () => {
      if (!editing) return;
      const sel = getSelection();
      if (!sel.rangeCount) return;
      const t = editableOf(sel.anchorNode);
      if (!t) return;
      if (t !== target || image) { target = t; selectImage(null); }
      range = sel.getRangeAt(0).cloneRange();
      show();
    });
    document.addEventListener("mousedown", (e) => {
      if (!editing || bar.contains(e.target) || pop.contains(e.target)) return;
      closePop();
      const fig = e.target.closest(".media-item.alignable");
      if (fig && !e.target.closest(".media-tools, .resize-handle")) {
        target = null; range = null; selectImage(fig); show(); return;
      }
      if (editableOf(e.target)) return;              // selectionchange takes it from here
      if (e.target.closest(".media-tools, .resize-handle, .crop-overlay, .lightbox")) return;
      hide();
    }, true);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && image) hide(); });
    window.addEventListener("scroll", () => { if (!bar.hidden) place(); }, { passive: true });
    window.addEventListener("resize", () => { if (!bar.hidden) place(); });
    // hide when leaving edit mode
    new MutationObserver(() => { if (!editing) hide(); }).observe(root, { attributes: true, attributeFilter: ["class"] });
  }

  document.execCommand("defaultParagraphSeparator", false, "p");
  document.querySelectorAll("[data-slot]").forEach((el) => {
    if (el.dataset.kind === "line") setupLine(el);
    else if (el.dataset.kind === "youtube") setupYoutube(el);
    else setupRich(el);
  });
  applyMode();
  setupFormatBar();
  root.classList.add("ep-ready");

  /* ---------- export (browser mode): the finished site as a .zip ---------- */
  async function exportSite() {
    if (!exportBtn || exportBtn.disabled) return;
    exportBtn.disabled = true;
    const label = exportBtn.textContent;
    exportBtn.textContent = "Exporting…";
    let ifr;
    try {
      const pages = [...new Set(["index.html", ...[...document.querySelectorAll(".site-nav a[href], a.brand[href]")]
        .map((a) => a.getAttribute("href")).filter((h) => /^[\w.-]+\.html$/.test(h))])];
      const files = [];
      const localIds = new Set();
      ifr = document.createElement("iframe");
      ifr.setAttribute("aria-hidden", "true");
      ifr.style.cssText = "position:fixed;left:0;top:0;width:1280px;height:800px;opacity:0;pointer-events:none;border:0;z-index:-1";
      document.body.appendChild(ifr);
      for (const page of pages) {
        setStatus(`Exporting ${page}…`, "busy");
        ifr.src = page + "?ep-export=1&t=" + Date.now();
        await new Promise((res) => { ifr.onload = res; });
        const d = ifr.contentDocument, w = ifr.contentWindow;
        for (let t = 0; t < 100 && !d.documentElement.classList.contains("ep-ready"); t++) await sleep(100);
        if (d.fonts) await d.fonts.ready;
        await sleep(900); // let layout.js settle
        const clone = d.documentElement.cloneNode(true);
        clone.querySelectorAll('.ep-toolbar, .fmt-bar, .fmt-pop, .crop-overlay, .lightbox, .ep-off-note, script[src^="js/editor.js"]').forEach((e) => e.remove());
        const walker = d.createTreeWalker(clone, NodeFilter.SHOW_COMMENT);
        const comments = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) comments.push(n);
        comments.forEach((c) => c.remove());
        clone.querySelectorAll("[data-slot]").forEach((s) => {
          s.querySelectorAll(".slot-hint, .slot-actions, input[type=file], [hidden]").forEach((e) => e.remove());
          if (s.classList.contains("is-empty")) s.innerHTML = "";
        });
        const attrs = ["contenteditable", "spellcheck", "data-placeholder", "data-count", "data-hint", "data-hint-label"];
        clone.querySelectorAll(attrs.map((a) => `[${a}]`).join(",")).forEach((e) => attrs.forEach((a) => e.removeAttribute(a)));
        clone.querySelectorAll(".project-intro").forEach((i) => i.style.removeProperty("grid-template-columns"));
        clone.querySelectorAll(".fmt-selected, .is-copied").forEach((e) => e.classList.remove("fmt-selected", "is-copied"));
        clone.querySelectorAll('[style=""]').forEach((e) => e.removeAttribute("style"));
        clone.removeAttribute("class");
        if (!clone.querySelector('script[src^="js/site.js"]')) {
          const s = d.createElement("script");
          s.src = "js/site.js"; s.defer = true;
          clone.querySelector("body").appendChild(s);
        }
        let html = "<!DOCTYPE html>\n" + clone.outerHTML.replace(/\n\s*\n\s*\n/g, "\n\n");
        // files kept in the browser: point them at content/uploads/<id>
        for (const [url, id] of w.EPBrowserStore.urlIds()) {
          if (html.includes(url)) { html = html.split(url).join("content/uploads/" + id); localIds.add(id); }
        }
        files.push({ name: page, data: html });
      }
      ifr.remove(); ifr = null;
      setStatus("Packing files…", "busy");
      for (const f of ["css/style.css", "js/layout.js", "js/site.js"]) {
        const r = await fetch(f, { cache: "no-store" });
        if (r.ok) files.push({ name: f, data: new Uint8Array(await r.arrayBuffer()) });
      }
      files.push({ name: ".nojekyll", data: "" });
      for (const id of localIds) {
        const rec = await BrowserStore.getFile(id);
        if (rec) files.push({ name: "content/uploads/" + id, data: new Uint8Array(await rec.blob.arrayBuffer()) });
      }
      // files that came with the template itself (already on the server)
      const have = new Set(files.map((f) => f.name));
      const linked = new Set(files.filter((f) => f.name.endsWith(".html"))
        .flatMap((f) => f.data.match(/content\/uploads\/[^"'#?)\s]+/g) || []).map((p) => decodeURIComponent(p)));
      for (const p of linked) {
        if (have.has(p)) continue;
        try { const r = await fetch(p); if (r.ok) files.push({ name: p, data: new Uint8Array(await r.arrayBuffer()) }); } catch {}
      }
      const blob = makeZip(files);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "e-portfolio-site.zip";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      setStatus("Exported e-portfolio-site.zip", "");
    } catch (e) {
      console.error(e);
      setStatus("Export failed. Please try again.", "error");
    } finally {
      if (ifr) ifr.remove();
      exportBtn.disabled = false;
      exportBtn.textContent = label;
    }
  }
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
})();

/* ---------- browser storage (used when there is no editor-server.js, e.g. on GitHub Pages) ---------- */
// Text and settings live in IndexedDB under "kv/content"; uploaded files under "files/<id>".
// In memory a file's src is a blob: URL and f.local holds its id; stored, its src is "local:<id>".
var EPBrowserStore = (window.EPBrowserStore = (function () {
  const DB = "ep-editor:" + location.pathname.replace(/[^/]*$/, "");
  let dbp;
  function open() {
    return dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("kv"); r.result.createObjectStore("files"); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  }
  async function req(store, fn, write) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, write ? "readwrite" : "readonly");
      const q = fn(t.objectStore(store));
      t.oncomplete = () => res(q && q.result);
      t.onerror = t.onabort = () => rej(t.error);
    });
  }
  const urls = new Map(); // id -> blob: URL
  function urlFor(id, blob) {
    if (!urls.has(id)) urls.set(id, URL.createObjectURL(blob));
    return urls.get(id);
  }
  function walk(o, cb) {
    if (Array.isArray(o)) o.forEach((x) => walk(x, cb));
    else if (o && typeof o === "object") {
      if (typeof o.src === "string" && o.src.startsWith("local:")) cb(o);
      for (const k in o) walk(o[k], cb);
    }
  }
  function forStorage(value) {
    return JSON.parse(JSON.stringify(value, (k, v) =>
      v && typeof v === "object" && !Array.isArray(v) && v.local ? Object.assign({}, v, { src: "local:" + v.local }) : v));
  }
  return {
    async loadContent() {
      if (!window.indexedDB) throw new Error("IndexedDB unavailable");
      let c = await req("kv", (s) => s.get("content"));
      if (!c) {
        try { const r = await fetch("content/content.json", { cache: "no-store" }); c = r.ok ? await r.json() : {}; } catch { c = {}; }
        await req("kv", (s) => s.put(c, "content"), true);
      }
      const refs = [];
      walk(c, (f) => refs.push(f));
      for (const f of refs) {
        const id = f.src.slice(6);
        const rec = await req("files", (s) => s.get(id));
        if (rec) { f.local = id; f.src = urlFor(id, rec.blob); }
      }
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      return c;
    },
    async saveSlot(id, value) {
      const v = forStorage(value);
      const db = await open();
      await new Promise((res, rej) => {
        const t = db.transaction("kv", "readwrite");
        const s = t.objectStore("kv");
        const g = s.get("content");
        g.onsuccess = () => { const c = g.result || {}; c[id] = v; s.put(c, "content"); };
        t.oncomplete = res;
        t.onerror = t.onabort = () => rej(t.error);
      });
    },
    async addFile(file) {
      const safe = (file.name || "file").replace(/[^a-z0-9._-]+/gi, "-").slice(-80);
      const id = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}-${safe}`;
      await req("files", (s) => s.put({ blob: file, name: file.name, type: file.type || "" }, id), true);
      return { src: urlFor(id, file), local: id, name: file.name, type: file.type || "" };
    },
    getFile(id) { return req("files", (s) => s.get(id)); },
    urlIds() { return [...urls].map(([id, url]) => [url, id]); },
  };
})());
var BrowserStore = EPBrowserStore;

/* ---------- a plain (stored, uncompressed) .zip ---------- */
function makeZip(files) {
  const enc = new TextEncoder();
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const name = enc.encode(f.name);
    const crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(h, name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true);
    c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.push(c, name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((n, p) => n + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}
