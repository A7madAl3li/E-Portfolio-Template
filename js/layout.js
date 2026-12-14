// Keeps the bottom of a project description level with the bottom of the image column
// beside it (its caption, or the images when there is no caption).
// Applies to .project-intro[data-align-bottoms] in the final look; widens or narrows
// the image column until both bottoms line up. Stays when the site is finalized.

(function () {
  const root = document.documentElement;
  // Widest the description gets (a comfortable reading width); leftover space goes between the columns.
  // data-align-bottoms="fill" lets the description fill the row instead, so there is no extra gap.
  const MAX_DESC = 680;
  const descTrack = (intro) => (intro.dataset.alignBottoms === "fill" ? "minmax(0, 1fr)" : `minmax(0, ${MAX_DESC}px)`);

  // Bottom of the last rendered line of text inside el (or null when it has none).
  function textBottom(el) {
    if (!el || el.hidden || !el.offsetParent) return null;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let bottom = null;
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim()) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.height > 0) bottom = Math.max(bottom ?? -Infinity, r.bottom);
    }
    return bottom;
  }

  function align(intro) {
    intro.style.gridTemplateColumns = "";
    const desc = intro.querySelector(".project-desc");
    const side = intro.querySelector(".project-thumb");
    if (!desc || !side || root.classList.contains("ep-editing") || side.classList.contains("is-empty")) return;
    if (getComputedStyle(intro).gridTemplateColumns.trim().split(/\s+/).length < 2) return; // stacked (phones)

    const media = side.querySelector(".slot-media");
    const sideBottom = () => {
      const caption = textBottom(side.querySelector(".slot-text"));
      return caption ?? (media || side).getBoundingClientRect().bottom;
    };
    const gap = parseFloat(getComputedStyle(intro).columnGap) || 0;
    const total = intro.clientWidth;
    const startW = side.getBoundingClientRect().width;
    const caption = side.querySelector(".slot-text");
    const measure = (w) => {
      intro.style.gridTemplateColumns = `${descTrack(intro)} ${w}px`;
      const d = textBottom(desc) ?? desc.getBoundingClientRect().bottom;
      const c = caption ? caption.getBoundingClientRect().height : 0;
      return { d, c, f: sideBottom() - d };
    };

    // f(w) grows with w, except where the description or caption re-wraps (it jumps there).
    // Scan for a stretch where f crosses zero without a re-wrap, then bisect it.
    const lo = 160, hi = Math.min(560, (total - gap) * 0.5);
    let prev = null, best = null;
    for (let w = lo; w <= hi + 0.01; w += 6) {
      const m = Object.assign({ w }, measure(w));
      if (prev && Math.abs(prev.d - m.d) < 0.5 && Math.abs(prev.c - m.c) < 0.5 && prev.f <= 0 && m.f >= 0) {
        let a = prev.w, b = m.w;
        for (let i = 0; i < 18; i++) {
          const mid = (a + b) / 2;
          if (measure(mid).f < 0) a = mid; else b = mid;
        }
        const wMid = (a + b) / 2;
        const exact = Math.abs(measure(wMid).f) <= 1;
        if (exact && (!best || best.err > 0 || Math.abs(wMid - startW) < Math.abs(best.w - startW))) best = { w: wMid, err: 0 };
      } else if (!best || (best.err > 0 && Math.abs(m.f) < best.err)) {
        best = { w, err: Math.abs(m.f) };
      }
      prev = m;
    }
    // No width lines them up (e.g. a narrow window where the text runs far below the images):
    // keep the normal layout rather than forcing an odd size.
    if (best && best.err > 3) best = null;
    intro.style.gridTemplateColumns = best ? `${descTrack(intro)} ${best.w.toFixed(2)}px` : "";
  }

  let queued = false;
  function run() {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      document.querySelectorAll(".project-intro[data-align-bottoms]").forEach(align);
    }, 30);
  }

  run();
  window.addEventListener("load", run);
  window.addEventListener("resize", run);
  if (document.fonts) document.fonts.ready.then(run);
  // Re-run when the editor switches modes or redraws a box.
  new MutationObserver(run).observe(root, { attributes: true, attributeFilter: ["class"] });
  document.querySelectorAll(".project-intro[data-align-bottoms]").forEach((el) =>
    new MutationObserver(run).observe(el, { childList: true, subtree: true, characterData: true })
  );
})();
