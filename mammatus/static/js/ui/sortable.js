// Put things in order by dragging them: with a mouse, a finger, or the arrow keys on a focused handle. Works for
// a row that wraps as well as a column, scrolls its scroller near the edges, and reports one move on drop.
export function sortable(box, { handle, scroller = null, onOrder }) {
  let drag = null;
  const kids = () => [...box.children].filter((x) => x.dataset.key);
  const order = () => kids().map((x) => x.dataset.key);
  const place = (x, y) => {
    const me = drag.el;
    for (const k of kids()) {
      if (k === me) continue;
      const r = k.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      const list = kids(), before = list.indexOf(me) > list.indexOf(k);
      box.insertBefore(me, before ? k : k.nextSibling);
      return;
    }
  };
  box.addEventListener("pointerdown", (e) => {
    const g = e.target.closest(handle), el = g?.closest("[data-key]");
    if (!el || !box.contains(el) || e.button > 0) return;
    e.preventDefault();
    drag = { el, id: e.pointerId, was: order().join() };
    g.setPointerCapture(e.pointerId);
    el.classList.add("lift");
  });
  box.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    place(e.clientX, e.clientY);
    if (scroller) {
      const r = scroller.getBoundingClientRect();
      if (e.clientY < r.top + 40) scroller.scrollTop -= 8; else if (e.clientY > r.bottom - 40) scroller.scrollTop += 8;
    }
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.el.classList.remove("lift");
    const now = order(), moved = now.join() !== drag.was;
    drag = null;
    if (moved) onOrder(now);
  };
  box.addEventListener("pointerup", end);
  box.addEventListener("pointercancel", end);
  box.addEventListener("keydown", (e) => {
    const g = e.target.closest(handle), el = g?.closest("[data-key]");
    const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!el || !d) return;
    const list = kids(), to = list[list.indexOf(el) + d];
    e.preventDefault(); e.stopPropagation();
    if (!to) return;
    box.insertBefore(el, d < 0 ? to : to.nextSibling);
    g.focus();
    onOrder(order());
  });
}
