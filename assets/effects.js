(() => {
  if (!("IntersectionObserver" in window)) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const SELECTOR = [
    ".welcome-copy > *",
    ".choice-link",
    ".service-band-wrap",
    "main > section",
    "main > .panel",
    "main > form.panel",
    ".support-story",
    ".support-alternative",
    ".catalog-items .select-card",
    ".summary-card",
    ".ladder-row",
    ".share-card",
    ".testimonial",
  ].join(",");

  const seen = new WeakSet();
  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const el = entry.target;
      io.unobserve(el);
      el.classList.add("is-in");
      setTimeout(() => {
        el.classList.remove("reveal", "is-in");
        el.style.transitionDelay = "";
      }, 1000);
    });
  }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });

  const register = (root) => {
    const found = root.matches && root.matches(SELECTOR) ? [root] : [];
    if (root.querySelectorAll) found.push(...root.querySelectorAll(SELECTOR));
    found.forEach((el, i) => {
      if (seen.has(el)) return;
      seen.add(el);
      // Skip elements that sit inside another animated block.
      if (el.parentElement && el.parentElement.closest(".reveal")) return;
      el.classList.add("reveal");
      el.style.transitionDelay = Math.min(i % 4, 3) * 70 + "ms";
      io.observe(el);
    });
  };

  register(document.body);
  new MutationObserver((records) => {
    records.forEach((r) => r.addedNodes.forEach((n) => n.nodeType === 1 && register(n)));
  }).observe(document.body, { childList: true, subtree: true });
})();
