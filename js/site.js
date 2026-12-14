// Small runtime for the published site (no editor):
//  - image boxes with a main image and small ones beside it: click a small one to swap it in
//  - click the main image to see it larger (as cropped)

(function () {
  // Swap two elements in place.
  function swap(a, b) {
    const mark = document.createComment("");
    a.replaceWith(mark);
    b.replaceWith(a);
    mark.replaceWith(b);
  }

  function openLightbox(main, whole) {
    const shown = main.firstElementChild;
    if (!shown) return;
    const copy = shown.cloneNode(true);
    copy.querySelectorAll("img").forEach((i) => i.removeAttribute("loading"));
    if (copy.tagName === "IMG") copy.removeAttribute("loading");
    // whole-image boxes: the frame takes the image's own shape; others are square
    const shape = whole && copy.classList.contains("fit-box") ? parseFloat(copy.style.aspectRatio) || 1 : 1;
    const overlay = document.createElement("div");
    overlay.className = "lightbox";
    const frame = document.createElement("div");
    frame.className = "lightbox-frame";
    frame.style.setProperty("--f", shape);
    frame.appendChild(copy);
    const close = document.createElement("button");
    close.type = "button";
    close.className = "lightbox-close";
    close.setAttribute("aria-label", "Close");
    close.textContent = "✕";
    overlay.append(frame, close);
    const shut = () => { overlay.remove(); document.removeEventListener("keydown", onKey); main.focus?.(); };
    const onKey = (e) => { if (e.key === "Escape") shut(); };
    overlay.addEventListener("click", shut);
    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    close.focus();
  }

  document.querySelectorAll('[data-layout="picker"]').forEach((slot) => {
    const main = slot.querySelector(".picker-main");
    if (!main) return;
    const whole = slot.dataset.fit === "whole";
    main.tabIndex = 0;
    main.setAttribute("role", "button");
    main.setAttribute("aria-label", "Enlarge image");
    main.addEventListener("click", () => openLightbox(main, whole));
    main.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openLightbox(main, whole); } });
    slot.querySelectorAll(".picker-thumb").forEach((btn) => {
      btn.addEventListener("click", () => {
        const a = main.firstElementChild, b = btn.firstElementChild;
        if (a && b) swap(a, b);
      });
    });
  });
})();
