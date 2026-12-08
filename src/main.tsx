import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "@fontsource/anton/400.css";
import "@fontsource-variable/work-sans";
import "./index.css";
import "./theme"; // aplica claro/oscuro antes del primer render
import "./viewport"; // área visible con el teclado del móvil abierto
import { installEdgeSwipe } from "./back";

// En el iPhone, deslizar desde el borde izquierdo equivale a "atrás".
if (__MOBILE__ && /iPhone|iPad|iPod/.test(navigator.userAgent)) installEdgeSwipe();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
