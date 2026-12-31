import "@fontsource/playfair-display/latin-800.css";
import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import ForestBackgroundPrompt from "./components/ForestBackgroundPrompt.jsx";
import CodeReviewHost from "./components/CodeReviewDialog.jsx";
import UpdateBanner from "./components/Updates.jsx";
import "./styles.css";
import "./activity.css";
import "./generated-files.css";
import "./layers.css";
import "./v103.css";
import "./code-review.css";
import "./context.css";
import "./costs.css";
import "./updates.css";
import "./side-preview.css";
import "./google-connectors.css";
import "./forest-skin.css";
import "./forest-controls.css";
import { installLayers } from "./layers.js";
import { installAppearanceListeners } from "./appearance.js";

installAppearanceListeners();
installLayers();

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
    <ForestBackgroundPrompt />
    <CodeReviewHost />
    <UpdateBanner />
  </React.StrictMode>
);
