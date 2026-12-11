import "./state/rename"; // lo primero: los demás leen lo guardado al cargar
import "./ui/nativeMenu";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import "./styles/app.css";
import { loadEngine } from "./engine/engine";

const root = createRoot(document.getElementById("root")!);

async function start() {
  // #design: la página del sistema de diseño (primitivas aisladas).
  if (location.hash === "#design") {
    const { DesignPage } = await import("./design/DesignPage");
    root.render(<StrictMode><MotionConfig reducedMotion="user"><DesignPage /></MotionConfig></StrictMode>);
    return;
  }
  await loadEngine();
  const { App } = await import("./app/App");
  root.render(
    <StrictMode>
      {/* Respeta "reducir movimiento" también en los fundidos de Motion. */}
      <MotionConfig reducedMotion="user">
        <App />
      </MotionConfig>
    </StrictMode>,
  );
}

start().catch((e) => {
  document.getElementById("root")!.textContent = `SpriteFox no pudo arrancar: ${e}`;
});
