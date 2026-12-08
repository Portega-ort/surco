/**
 * Área visible real de la pantalla, en variables CSS. En el iPhone el teclado
 * se dibuja encima de la página sin achicarla: lo «fijo abajo» (las hojas)
 * quedaría tapado. --vv-top y --vv-height siguen al área que queda libre.
 */
const vv = window.visualViewport;

function update() {
  if (!vv) return;
  const root = document.documentElement.style;
  root.setProperty("--vv-top", `${vv.offsetTop}px`);
  root.setProperty("--vv-height", `${vv.height}px`);
}

if (vv) {
  vv.addEventListener("resize", update);
  vv.addEventListener("scroll", update);
  update();
}
