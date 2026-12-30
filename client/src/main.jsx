import "@fontsource/playfair-display/latin-800.css";
import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./styles.css";
import { installAppearanceListeners } from "./appearance.js";

installAppearanceListeners();

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
